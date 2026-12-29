// Account, profile, consent-gated home location, and cross-device AI chat sync service.
// Reuses the existing backend for username-based login so emails are never exposed.

import { getSupabaseClient, isSupabaseConfigured } from "./supabaseClient.js";
import { deriveChatTitle, sortChatsByRecent } from "../utils/chatStorage.js";

const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
export const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getRedirectUrl() {
  if (typeof window === "undefined") return undefined;
  return `${window.location.origin}${window.location.pathname}`;
}

function normalizeProfileRow(row, authUser = null) {
  const meta = authUser?.user_metadata || {};
  const fallbackName =
    meta.display_name || meta.full_name || meta.name || row?.username || null;
  const fallbackAvatar = meta.avatar_url || meta.picture || null;
  return {
    id: row?.id || authUser?.id || null,
    email: authUser?.email || null,
    username: row?.username ?? null,
    displayName: row?.display_name ?? fallbackName,
    avatarUrl: row?.avatar_url ?? fallbackAvatar,
    homeLat:
      typeof row?.home_lat === "number" && Number.isFinite(row.home_lat)
        ? row.home_lat
        : null,
    homeLng:
      typeof row?.home_lng === "number" && Number.isFinite(row.home_lng)
        ? row.home_lng
        : null,
    homeLabel: row?.home_label ?? null,
    homeUpdatedAt: row?.home_updated_at ?? null,
  };
}

function normalizeCloudMessage(row) {
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    actions: Array.isArray(row.actions) ? row.actions : [],
    quickReplies: Array.isArray(row.quick_replies) ? row.quick_replies : [],
    progressSteps: Array.isArray(row.progress_steps) ? row.progress_steps : [],
    createdAt: row.created_at,
  };
}

function ensureClient() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Login is not configured yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to enable accounts."
    );
  }
  return client;
}

export { isSupabaseConfigured };

export async function loginWithEmailOrUsername({ identifier, password }) {
  const cleanId = String(identifier || "").trim();
  const pwd = String(password || "");
  if (!cleanId) {
    throw new Error("Enter your email or username.");
  }
  if (!pwd) {
    throw new Error("Enter your password.");
  }

  const client = ensureClient();

  if (cleanId.includes("@")) {
    const { data, error } = await client.auth.signInWithPassword({
      email: cleanId.toLowerCase(),
      password: pwd,
    });
    if (error) {
      throw new Error(error.message || "Invalid email or password.");
    }
    return data.user;
  }

  if (!USERNAME_REGEX.test(cleanId)) {
    throw new Error("Enter a valid email address or username (3–24 letters, numbers, or _).");
  }

  // Username login runs strictly on the backend so emails are never exposed.
  const res = await fetch(`${API_BASE_URL}/api/auth/login-username`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: cleanId, password: pwd }),
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok || !payload?.session?.access_token || !payload?.session?.refresh_token) {
    throw new Error(payload?.error || "Invalid username or password.");
  }

  const { data, error } = await client.auth.setSession({
    access_token: payload.session.access_token,
    refresh_token: payload.session.refresh_token,
  });
  if (error) {
    throw new Error(error.message || "Could not start your session.");
  }
  return data.user;
}

export async function loginWithGoogle() {
  const client = ensureClient();
  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: getRedirectUrl(),
    },
  });
  if (error) {
    throw new Error(error.message || "Google sign-in could not be started.");
  }
}

export async function checkUsernameAvailability(username) {
  const clean = String(username || "").trim();
  if (!USERNAME_REGEX.test(clean)) {
    return { checked: false, available: false };
  }
  try {
    const res = await fetch(
      `${API_BASE_URL}/api/auth/username-available?username=${encodeURIComponent(clean)}`
    );
    if (!res.ok) return { checked: false, available: true };
    const data = await res.json();
    return { checked: true, available: Boolean(data?.available) };
  } catch {
    return { checked: false, available: true };
  }
}

export async function registerWithEmail({ username, email, password, confirmPassword }) {
  const cleanUsername = String(username || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const pwd = String(password || "");
  const confirm = String(confirmPassword || "");

  if (!USERNAME_REGEX.test(cleanUsername)) {
    throw new Error("Username must be 3–24 characters using letters, numbers, or underscores.");
  }
  if (!EMAIL_REGEX.test(cleanEmail)) {
    throw new Error("Enter a valid email address.");
  }
  if (pwd.length < 8) {
    throw new Error("Password must be at least 8 characters.");
  }
  if (pwd !== confirm) {
    throw new Error("Passwords do not match.");
  }

  const avail = await checkUsernameAvailability(cleanUsername);
  if (avail.checked && !avail.available) {
    throw new Error("That username is already taken. Please choose another.");
  }

  const client = ensureClient();
  const { data, error } = await client.auth.signUp({
    email: cleanEmail,
    password: pwd,
    options: {
      emailRedirectTo: getRedirectUrl(),
      data: {
        username: cleanUsername.toLowerCase(),
        display_name: cleanUsername,
      },
    },
  });
  if (error) {
    throw new Error(error.message || "Could not create your account.");
  }

  return {
    user: data.user ?? null,
    needsEmailVerification: Boolean(data.user && !data.session),
  };
}

export async function sendPasswordResetEmail(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!EMAIL_REGEX.test(cleanEmail)) {
    throw new Error("Enter a valid email address.");
  }
  const client = ensureClient();
  const { error } = await client.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo: getRedirectUrl(),
  });
  if (error) {
    throw new Error(error.message || "Could not send password reset email.");
  }
}

export async function updateAccountPassword(newPassword, confirmPassword) {
  const pwd = String(newPassword || "");
  const confirm = String(confirmPassword || "");
  if (pwd.length < 8) {
    throw new Error("New password must be at least 8 characters.");
  }
  if (pwd !== confirm) {
    throw new Error("Passwords do not match.");
  }
  const client = ensureClient();
  const { error } = await client.auth.updateUser({ password: pwd });
  if (error) {
    throw new Error(error.message || "Could not update your password.");
  }
}

export async function signOutAccount() {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function fetchUserProfile(authUser) {
  if (!authUser?.id) return null;
  const client = ensureClient();
  const { data, error } = await client
    .from("profiles")
    .select("id,username,display_name,avatar_url,home_lat,home_lng,home_label,home_updated_at")
    .eq("id", authUser.id)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || "Could not load your profile.");
  }

  if (!data) {
    const meta = authUser.user_metadata || {};
    const initial = {
      id: authUser.id,
      display_name: meta.display_name || meta.full_name || meta.name || null,
      avatar_url: meta.avatar_url || meta.picture || null,
    };
    const { data: inserted } = await client
      .from("profiles")
      .upsert(initial, { onConflict: "id" })
      .select("id,username,display_name,avatar_url,home_lat,home_lng,home_label,home_updated_at")
      .maybeSingle();
    return normalizeProfileRow(inserted || initial, authUser);
  }

  return normalizeProfileRow(data, authUser);
}

export async function updateUserProfile(authUser, { username, displayName }) {
  const client = ensureClient();
  const cleanUsername =
    typeof username === "string" && username.trim() !== ""
      ? username.trim().toLowerCase()
      : null;
  if (cleanUsername && !USERNAME_REGEX.test(cleanUsername)) {
    throw new Error("Username must be 3–24 characters using letters, numbers, or underscores.");
  }
  const cleanDisplayName =
    typeof displayName === "string" && displayName.trim() !== ""
      ? displayName.trim().slice(0, 80)
      : null;

  const { data, error } = await client
    .from("profiles")
    .update({
      username: cleanUsername,
      display_name: cleanDisplayName,
    })
    .eq("id", authUser.id)
    .select("id,username,display_name,avatar_url,home_lat,home_lng,home_label,home_updated_at")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new Error("That username is already taken. Please choose another.");
    }
    throw new Error(error.message || "Could not save profile changes.");
  }
  return normalizeProfileRow(data, authUser);
}

export async function saveHomeLocation(authUser, { latitude, longitude, label = null }) {
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new Error("Valid latitude and longitude coordinates are required.");
  }
  const client = ensureClient();
  const cleanLabel =
    typeof label === "string" && label.trim() !== "" ? label.trim().slice(0, 120) : null;

  const { data, error } = await client
    .from("profiles")
    .update({
      home_lat: Number(latitude.toFixed(6)),
      home_lng: Number(longitude.toFixed(6)),
      home_label: cleanLabel,
      home_updated_at: new Date().toISOString(),
    })
    .eq("id", authUser.id)
    .select("id,username,display_name,avatar_url,home_lat,home_lng,home_label,home_updated_at")
    .single();

  if (error) {
    throw new Error(error.message || "Could not save home location.");
  }
  return normalizeProfileRow(data, authUser);
}

export async function deleteHomeLocation(authUser) {
  const client = ensureClient();
  const { data, error } = await client
    .from("profiles")
    .update({
      home_lat: null,
      home_lng: null,
      home_label: null,
      home_updated_at: null,
    })
    .eq("id", authUser.id)
    .select("id,username,display_name,avatar_url,home_lat,home_lng,home_label,home_updated_at")
    .single();

  if (error) {
    throw new Error(error.message || "Could not remove home location.");
  }
  return normalizeProfileRow(data, authUser);
}

// ---------- Cross-device synced AI chat history (RLS enforced) ----------

export async function fetchCloudChats(userId) {
  const client = ensureClient();
  const { data: chatRows, error: chatErr } = await client
    .from("ai_chats")
    .select("id,title,title_edited,excluded_shelter_ids,last_shelter_id,flow_state,created_at,updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });

  if (chatErr) {
    throw new Error(chatErr.message || "Could not load chat history.");
  }
  if (!Array.isArray(chatRows) || chatRows.length === 0) {
    return [];
  }

  const chatIds = chatRows.map((c) => c.id);
  const { data: msgRows, error: msgErr } = await client
    .from("ai_messages")
    .select("id,chat_id,role,text,warnings,actions,quick_replies,progress_steps,created_at")
    .eq("user_id", userId)
    .in("chat_id", chatIds)
    .order("created_at", { ascending: true });

  if (msgErr) {
    throw new Error(msgErr.message || "Could not load chat messages.");
  }

  const byChat = new Map();
  for (const row of msgRows || []) {
    if (!byChat.has(row.chat_id)) byChat.set(row.chat_id, []);
    byChat.get(row.chat_id).push(normalizeCloudMessage(row));
  }

  return sortChatsByRecent(
    chatRows.map((c) => ({
      id: c.id,
      title: c.title || "New chat",
      titleEdited: Boolean(c.title_edited),
      excludedShelterIds: Array.isArray(c.excluded_shelter_ids)
        ? c.excluded_shelter_ids
        : [],
      lastShelterId: c.last_shelter_id ?? null,
      flowState: c.flow_state ?? null,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      messages: byChat.get(c.id) || [],
    }))
  );
}

export async function createCloudChat(userId, {
  title = "New chat",
  titleEdited = false,
  excludedShelterIds = [],
  lastShelterId = null,
  flowState = null,
} = {}) {
  const client = ensureClient();
  const { data, error } = await client
    .from("ai_chats")
    .insert({
      user_id: userId,
      title,
      title_edited: titleEdited,
      excluded_shelter_ids: excludedShelterIds,
      last_shelter_id: lastShelterId,
      flow_state: flowState,
    })
    .select("id,title,title_edited,excluded_shelter_ids,last_shelter_id,flow_state,created_at,updated_at")
    .single();

  if (error) {
    throw new Error(error.message || "Could not save chat.");
  }
  return {
    id: data.id,
    title: data.title,
    titleEdited: Boolean(data.title_edited),
    excludedShelterIds: Array.isArray(data.excluded_shelter_ids)
      ? data.excluded_shelter_ids
      : [],
    lastShelterId: data.last_shelter_id ?? null,
    flowState: data.flow_state ?? null,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    messages: [],
  };
}

export async function updateCloudChat(userId, chatId, patch = {}) {
  const client = ensureClient();
  const dbPatch = {};
  if (patch.title !== undefined) dbPatch.title = patch.title;
  if (patch.titleEdited !== undefined) dbPatch.title_edited = Boolean(patch.titleEdited);
  if (patch.excludedShelterIds !== undefined) {
    dbPatch.excluded_shelter_ids = patch.excludedShelterIds;
  }
  if (patch.lastShelterId !== undefined) dbPatch.last_shelter_id = patch.lastShelterId;
  if (patch.flowState !== undefined) dbPatch.flow_state = patch.flowState;
  dbPatch.updated_at = new Date().toISOString();

  const { error } = await client
    .from("ai_chats")
    .update(dbPatch)
    .eq("id", chatId)
    .eq("user_id", userId);

  if (error) {
    throw new Error(error.message || "Could not update chat.");
  }
}

export async function deleteCloudChat(userId, chatId) {
  const client = ensureClient();
  const { error } = await client
    .from("ai_chats")
    .delete()
    .eq("id", chatId)
    .eq("user_id", userId);

  if (error) {
    throw new Error(error.message || "Could not delete chat.");
  }
}

export async function insertCloudMessages(userId, chatId, messages = []) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const client = ensureClient();
  const baseMs = Date.now();
  const rows = messages.map((m, idx) => ({
    chat_id: chatId,
    user_id: userId,
    role: m.role,
    text: String(m.text ?? ""),
    warnings: Array.isArray(m.warnings) ? m.warnings : [],
    actions: Array.isArray(m.actions) ? m.actions : [],
    quick_replies: Array.isArray(m.quickReplies) ? m.quickReplies : [],
    progress_steps: Array.isArray(m.progressSteps) ? m.progressSteps : [],
    created_at: new Date(baseMs + idx).toISOString(),
  }));

  const { data, error } = await client
    .from("ai_messages")
    .insert(rows)
    .select("id,chat_id,role,text,warnings,actions,quick_replies,progress_steps,created_at");

  if (error) {
    throw new Error(error.message || "Could not save messages.");
  }
  return (data || []).map(normalizeCloudMessage);
}

export async function updateCloudMessage(userId, messageId, message) {
  const client = ensureClient();
  const { data, error } = await client
    .from("ai_messages")
    .update({
      text: String(message.text ?? ""),
      warnings: Array.isArray(message.warnings) ? message.warnings : [],
      actions: Array.isArray(message.actions) ? message.actions : [],
      quick_replies: Array.isArray(message.quickReplies) ? message.quickReplies : [],
      progress_steps: Array.isArray(message.progressSteps) ? message.progressSteps : [],
    })
    .eq("id", messageId)
    .eq("user_id", userId)
    .select("id,chat_id,role,text,warnings,actions,quick_replies,progress_steps,created_at")
    .single();

  if (error) {
    throw new Error(error.message || "Could not update message.");
  }
  return normalizeCloudMessage(data);
}

export async function uploadGuestChatToCloud(
  userId,
  { messages = [], excludedShelterIds = [], lastShelterId = null, flowState = null }
) {
  const firstUser = messages.find((m) => m.role === "user" && String(m.text || "").trim());
  const title = firstUser ? deriveChatTitle(firstUser.text) : "Saved guest chat";
  const chat = await createCloudChat(userId, {
    title,
    titleEdited: false,
    excludedShelterIds,
    lastShelterId,
    flowState,
  });
  const savedMessages = await insertCloudMessages(userId, chat.id, messages);
  return { ...chat, messages: savedMessages };
}
