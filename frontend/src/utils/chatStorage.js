// Chat record utilities and privacy-safe guest session draft helpers.
// Replaces earlier localStorage chat saving:
// - Guests save NO chat history or personal data in localStorage or the database.
// - Guests keep only their unsent typed/pasted draft in sessionStorage for the current visit
//   (survives closing the chat panel and page refresh within the same tab/visit).
// - Logged-in users sync chat history securely via Supabase with Row Level Security.

export const LEGACY_CHATS_STORAGE_KEY = "alertx_ai_chats_v1";
export const LEGACY_DRAFTS_STORAGE_KEY = "alertx_ai_drafts_v1";
export const LEGACY_ACTIVE_CHAT_STORAGE_KEY = "alertx_ai_active_chat_v1";
export const GUEST_DRAFT_SESSION_KEY = "alertx_ai_guest_draft_v1";
export const NEW_CHAT_DRAFT_KEY = "__new__";

const MAX_TITLE_LENGTH = 48;

function resolveSessionStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveLocalStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function purgeLegacyLocalChatStorage(customLocalStorage) {
  const storage = resolveLocalStorage(customLocalStorage);
  if (!storage) return;
  try {
    storage.removeItem(LEGACY_CHATS_STORAGE_KEY);
    storage.removeItem(LEGACY_DRAFTS_STORAGE_KEY);
    storage.removeItem(LEGACY_ACTIVE_CHAT_STORAGE_KEY);
  } catch {
    // Ignore restricted storage environments.
  }
}

export function loadGuestDraft(customSessionStorage) {
  const storage = resolveSessionStorage(customSessionStorage);
  if (!storage) return "";
  try {
    const val = storage.getItem(GUEST_DRAFT_SESSION_KEY);
    return typeof val === "string" ? val : "";
  } catch {
    return "";
  }
}

export function saveGuestDraft(text, customSessionStorage) {
  const storage = resolveSessionStorage(customSessionStorage);
  if (!storage) {
    return {
      ok: false,
      error: "Browser session storage is unavailable. Draft will be kept only until you refresh.",
    };
  }
  try {
    if (typeof text === "string" && text.length > 0) {
      storage.setItem(GUEST_DRAFT_SESSION_KEY, text);
    } else {
      storage.removeItem(GUEST_DRAFT_SESSION_KEY);
    }
    return { ok: true, error: null };
  } catch {
    return {
      ok: false,
      error: "Could not keep your draft for refresh. Text stays safe while this page is open.",
    };
  }
}

export function clearGuestSessionStorage(customSessionStorage) {
  const storage = resolveSessionStorage(customSessionStorage);
  if (!storage) return;
  try {
    storage.removeItem(GUEST_DRAFT_SESSION_KEY);
  } catch {
    // Ignore.
  }
}

export function createChatId(nowMs = Date.now()) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `chat-${nowMs}-${rand}`;
}

export function deriveChatTitle(firstUserMessage) {
  const clean = String(firstUserMessage || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "New chat";
  if (clean.length <= MAX_TITLE_LENGTH) return clean;
  return `${clean.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

export function formatChatTimestamp(isoString) {
  if (!isoString) return "";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return String(isoString);
  try {
    return parsed.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return parsed.toISOString();
  }
}

export function createEmptyChat({
  id = createChatId(),
  nowIso = new Date().toISOString(),
} = {}) {
  return {
    id,
    title: "New chat",
    titleEdited: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    messages: [],
    excludedShelterIds: [],
    lastShelterId: null,
    flowState: null,
  };
}

export function sortChatsByRecent(chats = []) {
  return [...chats].sort((a, b) => {
    const aMs = Date.parse(a?.updatedAt || a?.createdAt || 0) || 0;
    const bMs = Date.parse(b?.updatedAt || b?.createdAt || 0) || 0;
    return bMs - aMs;
  });
}

export function upsertChatMessages(
  chats,
  {
    chatId,
    messagesToAppend = [],
    replaceMessageId = null,
    replacementMessage = null,
    excludedShelterIds,
    lastShelterId,
    flowState,
    nowIso = new Date().toISOString(),
  }
) {
  const idx = chats.findIndex((c) => c.id === chatId);
  const target =
    idx >= 0
      ? { ...chats[idx], messages: [...chats[idx].messages] }
      : createEmptyChat({ id: chatId, nowIso });

  if (replaceMessageId && replacementMessage) {
    const mIdx = target.messages.findIndex((m) => m.id === replaceMessageId);
    if (mIdx >= 0) {
      target.messages[mIdx] = replacementMessage;
    } else {
      target.messages.push(replacementMessage);
    }
  }

  if (Array.isArray(messagesToAppend) && messagesToAppend.length > 0) {
    target.messages.push(...messagesToAppend);
  }

  if (!target.titleEdited && (!target.title || target.title === "New chat")) {
    const firstUser = target.messages.find((m) => m.role === "user" && m.text.trim());
    if (firstUser) {
      target.title = deriveChatTitle(firstUser.text);
    }
  }

  if (excludedShelterIds !== undefined) {
    target.excludedShelterIds = excludedShelterIds;
  }
  if (lastShelterId !== undefined) {
    target.lastShelterId = lastShelterId;
  }
  if (flowState !== undefined) {
    target.flowState = flowState;
  }

  target.updatedAt = nowIso;

  const rest = idx >= 0 ? chats.filter((_, i) => i !== idx) : chats;
  return sortChatsByRecent([target, ...rest]);
}

export function renameChat(chats, chatId, newTitle, nowIso = new Date().toISOString()) {
  const clean = String(newTitle || "").replace(/\s+/g, " ").trim();
  if (!clean) return chats;
  return chats.map((chat) =>
    chat.id === chatId
      ? { ...chat, title: clean, titleEdited: true, updatedAt: nowIso }
      : chat
  );
}

export function deleteChat(chats, chatId) {
  return chats.filter((chat) => chat.id !== chatId);
}

export function filterChats(chats, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return chats;
  return chats.filter((chat) => {
    if (String(chat.title || "").toLowerCase().includes(q)) return true;
    return Array.isArray(chat.messages)
      ? chat.messages.some((m) => String(m?.text || "").toLowerCase().includes(q))
      : false;
  });
}
