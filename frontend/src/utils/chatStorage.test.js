import { describe, it, expect } from "vitest";
import {
  GUEST_DRAFT_SESSION_KEY,
  LEGACY_ACTIVE_CHAT_STORAGE_KEY,
  LEGACY_CHATS_STORAGE_KEY,
  LEGACY_DRAFTS_STORAGE_KEY,
  clearGuestSessionStorage,
  deleteChat,
  deriveChatTitle,
  filterChats,
  formatChatTimestamp,
  loadGuestDraft,
  purgeLegacyLocalChatStorage,
  renameChat,
  saveGuestDraft,
  upsertChatMessages,
} from "./chatStorage.js";

function createMemoryStorage({ throwOnSet = null } = {}) {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (throwOnSet) throw throwOnSet;
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("chatStorage (guest privacy-safe + synced record helpers)", () => {
  it("keeps guest unsent draft in sessionStorage for same-visit refresh without cutting long paste", () => {
    const session = createMemoryStorage();
    const longPaste = "Flood water rising near bus stand. ".repeat(500);

    const res = saveGuestDraft(longPaste, session);
    expect(res.ok).toBe(true);
    expect(loadGuestDraft(session)).toBe(longPaste);
    expect(session.getItem(GUEST_DRAFT_SESSION_KEY).length).toBe(longPaste.length);

    clearGuestSessionStorage(session);
    expect(loadGuestDraft(session)).toBe("");
  });

  it("purges legacy localStorage chat saving keys so guests keep no browser history", () => {
    const local = createMemoryStorage();
    local.setItem(LEGACY_CHATS_STORAGE_KEY, "[{}]");
    local.setItem(LEGACY_DRAFTS_STORAGE_KEY, "{}");
    local.setItem(LEGACY_ACTIVE_CHAT_STORAGE_KEY, "chat-1");

    purgeLegacyLocalChatStorage(local);

    expect(local.getItem(LEGACY_CHATS_STORAGE_KEY)).toBeNull();
    expect(local.getItem(LEGACY_DRAFTS_STORAGE_KEY)).toBeNull();
    expect(local.getItem(LEGACY_ACTIVE_CHAT_STORAGE_KEY)).toBeNull();
  });

  it("reports clearly when guest sessionStorage cannot save draft", () => {
    const blocked = createMemoryStorage({ throwOnSet: new Error("blocked") });
    const res = saveGuestDraft("unsent text", blocked);
    expect(res.ok).toBe(false);
    expect(res.error.toLowerCase()).toContain("could not keep");
  });

  it("derives title from first user message and preserves it across subsequent messages", () => {
    const now1 = "2026-12-29T10:00:00.000Z";
    const now2 = "2026-12-29T10:05:00.000Z";

    let chats = upsertChatMessages([], {
      chatId: "chat-a",
      messagesToAppend: [
        { id: "u1", role: "user", text: "Need shelter near Bapatla beach road" },
        { id: "a1", role: "assistant", text: "Checking nearby shelters." },
      ],
      nowIso: now1,
    });

    expect(chats[0].title).toBe("Need shelter near Bapatla beach road");
    expect(formatChatTimestamp(now1)).toBeTruthy();

    chats = upsertChatMessages(chats, {
      chatId: "chat-a",
      messagesToAppend: [{ id: "u2", role: "user", text: "Another shelter" }],
      nowIso: now2,
    });
    expect(chats[0].title).toBe("Need shelter near Bapatla beach road");
    expect(chats[0].updatedAt).toBe(now2);
  });

  it("supports search (title & body), sticky rename, delete, and safe title truncation", () => {
    let chats = upsertChatMessages([], {
      chatId: "c1",
      messagesToAppend: [
        { id: "u1", role: "user", text: "Flood in Vizag" },
        { id: "a1", role: "assistant", text: "Nearest school shelter listed." },
      ],
      nowIso: "2026-12-29T09:00:00.000Z",
    });
    chats = upsertChatMessages(chats, {
      chatId: "c2",
      messagesToAppend: [{ id: "u2", role: "user", text: "Heavy wind in Nellore" }],
      nowIso: "2026-12-29T11:00:00.000Z",
    });

    expect(filterChats(chats, "school")[0].id).toBe("c1");
    expect(filterChats(chats, "NELLORE")).toHaveLength(1);

    chats = renameChat(chats, "c1", "Family Evacuation");
    expect(chats.find((c) => c.id === "c1").title).toBe("Family Evacuation");
    expect(chats.find((c) => c.id === "c1").titleEdited).toBe(true);

    expect(deleteChat(chats, "c2")).toHaveLength(1);
    expect(deriveChatTitle("   ")).toBe("New chat");
    expect(deriveChatTitle("A".repeat(120)).endsWith("…")).toBe(true);
  });
});
