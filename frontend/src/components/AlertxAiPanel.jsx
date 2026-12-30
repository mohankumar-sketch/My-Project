import { useEffect, useRef, useState } from "react";
import {
  X,
  Send,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  Sparkles,
  Menu,
  MapPin,
  RefreshCw,
  Route,
  ShieldAlert,
  PhoneCall,
  HelpCircle,
  History,
  SquarePen,
  Search,
  Pencil,
  Trash2,
  Check,
  Copy,
  Share2,
  MessageSquare,
  Navigation,
  Activity,
  Bell,
  Layers,
} from "lucide-react";
import {
  filterChats,
  formatChatTimestamp,
} from "../utils/chatStorage.js";
import {
  PRIMARY_QUICK_REPLIES,
} from "../utils/quickReplyFlows.js";

export const AI_WELCOME_NOTE =
  "Hi, I'm AlertX AI. I can help you find a shelter and a road route. Tap Menu or type your town name. In any emergency, call 112.";

export const AI_MENU_COMMANDS = Object.freeze([
  { id: "find_shelter", label: "Find nearest shelter", Icon: MapPin },
  { id: "another_shelter", label: "Another shelter", Icon: RefreshCw },
  { id: "show_route", label: "Show route", Icon: Route },
  { id: "check_hazard", label: "Check hazard here", Icon: ShieldAlert },
  { id: "emergency", label: "Emergency help", Icon: PhoneCall, isEmergency: true },
  { id: "help", label: "What can you do?", Icon: HelpCircle },
]);

function ProgressStepRow({ step }) {
  return (
    <div
      className={`ds-ai-progress-item ds-ai-progress-item--${step.status}`}
      role="listitem"
    >
      {step.status === "running" && (
        <Loader2
          size={13}
          strokeWidth={2.2}
          className="ds-spin ds-ai-step-icon--running"
          aria-label="In progress"
        />
      )}
      {step.status === "done" && (
        <CheckCircle2
          size={13}
          strokeWidth={2.2}
          className="ds-ai-step-icon--done"
          aria-label="Succeeded"
        />
      )}
      {step.status === "warning" && (
        <AlertTriangle
          size={13}
          strokeWidth={2.2}
          className="ds-ai-step-icon--warning"
          aria-label="Warning"
        />
      )}
      <div className="ds-ai-progress-copy">
        <span className="ds-ai-progress-label">{step.label}</span>
        {step.status === "warning" && step.reason && (
          <span className="ds-ai-progress-reason">{step.reason}</span>
        )}
      </div>
    </div>
  );
}

function renderMessageBody(text) {
  const raw = String(text || "");
  if (!raw.trim()) return null;
  const lines = raw.split(/\r?\n/);

  const hasStructure = lines.some((line) => {
    const trimmed = line.trim();
    return (
      trimmed.startsWith("•") ||
      trimmed.startsWith("- ") ||
      /^\*\*[^*]+\*\*$/.test(trimmed)
    );
  });
  if (!hasStructure) {
    return <p className="ds-ai-msg-text ds-ai-msg-prewrap">{raw}</p>;
  }

  return (
    <div className="ds-ai-msg-structured">
      {lines
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, i) => {
          const headingMatch = /^\*\*([^*]+)\*\*$/.exec(line);
          if (headingMatch) {
            return (
              <strong key={`h-${i}`} className="ds-ai-section-heading">
                {headingMatch[1]}
              </strong>
            );
          }
          if (line.startsWith("•") || line.startsWith("- ")) {
            return (
              <div key={`b-${i}`} className="ds-ai-bullet-line">
                {line}
              </div>
            );
          }
          return (
            <p key={`p-${i}`} className="ds-ai-msg-text ds-ai-msg-prefix">
              {line}
            </p>
          );
        })}
    </div>
  );
}

function MessageActionButtons({
  actions = [],
  sampleNotice = null,
  onActionClick,
  onCopy,
  onNativeShare,
  msgId,
}) {
  const [copyStatus, setCopyStatus] = useState(null);
  const [pendingConfirmIdx, setPendingConfirmIdx] = useState(null);
  if (!Array.isArray(actions) || actions.length === 0) return null;

  async function handleCopy(text) {
    try {
      if (onCopy) {
        const ok = await onCopy(text);
        setCopyStatus(ok ? "Copied. Paste it into any app." : "Could not copy. Select the text above.");
        return;
      }
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopyStatus("Copied. Paste it into any app.");
        return;
      }
      setCopyStatus("Could not copy. Select the text above.");
    } catch {
      setCopyStatus("Could not copy. Select the text above.");
    }
  }

  async function handleNativeShare(text) {
    if (onNativeShare) {
      await onNativeShare(text);
      return;
    }
    if (navigator?.share) {
      try {
        await navigator.share({ text });
      } catch {
        // User cancelled or share unavailable.
      }
    }
  }

  const pendingAction =
    pendingConfirmIdx !== null ? actions[pendingConfirmIdx] : null;

  return (
    <div className="ds-ai-action-group">
      {sampleNotice && (
        <span className="ds-ai-sample-note" role="note">
          {sampleNotice}
        </span>
      )}
      <div className="ds-ai-action-row">
        {actions.map((action, idx) => {
          const key = `${msgId}-act-${idx}`;
          if (action.type === "confirm_dial") {
            return (
              <button
                key={key}
                type="button"
                className="ds-ai-action-btn ds-ai-action-btn--emergency"
                title={action.title || action.label}
                aria-label={action.title || action.label}
                onClick={() => setPendingConfirmIdx(idx)}
              >
                <PhoneCall size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "confirm_share") {
            return (
              <button
                key={key}
                type="button"
                className="ds-ai-action-btn ds-ai-action-btn--share"
                title={action.title || action.label}
                aria-label={action.title || action.label}
                onClick={() => setPendingConfirmIdx(idx)}
              >
                <Share2 size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "confirm_directions") {
            return (
              <button
                key={key}
                type="button"
                className={`ds-ai-action-btn ${action.isSample ? "ds-ai-action-btn--sample" : ""}`}
                title={action.title || action.label}
                aria-label={action.title || action.label}
                onClick={() => setPendingConfirmIdx(idx)}
              >
                <Navigation size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "locate") {
            return (
              <button
                key={key}
                type="button"
                className={`ds-ai-action-btn ${action.isSample ? "ds-ai-action-btn--sample" : ""}`}
                title={action.title || action.label}
                aria-label={action.title || action.label}
                onClick={() => onActionClick?.(action)}
              >
                <MapPin size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "route") {
            return (
              <button
                key={key}
                type="button"
                className={`ds-ai-action-btn ds-ai-action-btn--primary ${action.isSample ? "ds-ai-action-btn--sample" : ""}`}
                title={action.title || action.label}
                aria-label={action.title || action.label}
                onClick={() => onActionClick?.(action)}
              >
                <Route size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "telemetry") {
            return (
              <button
                key={key}
                type="button"
                className="ds-ai-action-btn"
                title={action.title || "Open live telemetry"}
                onClick={() => onActionClick?.(action)}
              >
                <Activity size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "action") {
            const actId = action.action?.id;
            const Icon =
              actId === "show_alerts"
                ? Bell
                : actId === "switch_map_type"
                  ? Layers
                  : actId === "open_history"
                    ? History
                    : MapPin;
            return (
              <button
                key={key}
                type="button"
                className="ds-ai-action-btn"
                onClick={() => onActionClick?.(action)}
              >
                <Icon size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "dial") {
            return (
              <a
                key={key}
                href={action.href || `tel:${action.number || "112"}`}
                className="ds-ai-action-btn ds-ai-action-btn--emergency"
              >
                <PhoneCall size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </a>
            );
          }
          if (action.type === "sms") {
            return (
              <a
                key={key}
                href={action.href}
                className="ds-ai-action-btn ds-ai-action-btn--primary"
              >
                <MessageSquare size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </a>
            );
          }
          if (action.type === "copy") {
            return (
              <button
                key={key}
                type="button"
                className="ds-ai-action-btn"
                onClick={() => handleCopy(action.shareText)}
              >
                <Copy size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          if (action.type === "native_share") {
            return (
              <button
                key={key}
                type="button"
                className="ds-ai-action-btn"
                onClick={() => handleNativeShare(action.shareText)}
              >
                <Share2 size={13} strokeWidth={2.2} aria-hidden="true" />
                <span>{action.label}</span>
              </button>
            );
          }
          return null;
        })}
      </div>

      {pendingAction && (
        <div className="ds-ai-confirm-bar" role="alertdialog" aria-label="Confirm action">
          <span className="ds-ai-confirm-text">{pendingAction.confirmText}</span>
          <div className="ds-ai-confirm-actions">
            <button
              type="button"
              className="ds-ai-history-confirm-btn"
              onClick={() => setPendingConfirmIdx(null)}
            >
              Cancel
            </button>
            {pendingAction.type === "confirm_dial" && (
              <a
                href={`tel:${pendingAction.number || "112"}`}
                className="ds-ai-history-confirm-btn ds-ai-history-confirm-btn--danger"
                onClick={() => setPendingConfirmIdx(null)}
              >
                {pendingAction.confirmLabel || `Open dialer (${pendingAction.number || "112"})`}
              </a>
            )}
            {pendingAction.type === "confirm_directions" && (
              <a
                href={pendingAction.href}
                target="_blank"
                rel="noopener noreferrer"
                className="ds-ai-history-confirm-btn ds-ai-history-confirm-btn--primary"
                onClick={() => setPendingConfirmIdx(null)}
              >
                {pendingAction.confirmLabel || "Open Directions"}
              </a>
            )}
            {pendingAction.type === "confirm_share" && (
              <button
                type="button"
                className="ds-ai-history-confirm-btn ds-ai-history-confirm-btn--primary"
                onClick={() => {
                  const act = pendingAction;
                  setPendingConfirmIdx(null);
                  onActionClick?.(act);
                }}
              >
                {pendingAction.confirmLabel || "Continue"}
              </button>
            )}
          </div>
        </div>
      )}

      {copyStatus && (
        <span className="ds-ai-copy-status" role="status">
          {copyStatus}
        </span>
      )}
    </div>
  );
}

export default function AlertxAiPanel({
  messages = [],
  liveSteps = [],
  loading = false,
  error = null,
  storageError = null,
  onDismissStorageError,
  menuOpenSignal = 0,
  historyOpenSignal = 0,
  draft = "",
  onDraftChange,
  isAuthenticated = false,
  guestSavePrompt = false,
  onSaveGuestChat,
  onDiscardGuestChat,
  savedChats = [],
  draftsByChat = {},
  activeChatId = null,
  onSelectChat,
  onNewChat,
  onRenameChat,
  onDeleteChat,
  onQuickReply,
  onActionClick,
  onSendMessage,
  onOpenShelterList,
  onClose,
}) {
  const [localDraft, setLocalDraft] = useState(draft);
  const isDraftControlled = typeof onDraftChange === "function";
  const inputValue = isDraftControlled ? draft : localDraft;

  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [editingChatId, setEditingChatId] = useState(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [openStepsByMsg, setOpenStepsByMsg] = useState({});

  const endRef = useRef(null);
  const composerRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    if (!isAuthenticated && historyOpen) {
      setHistoryOpen(false);
    }
  }, [isAuthenticated, historyOpen]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages, liveSteps, loading, error]);

  useEffect(() => {
    if (menuOpenSignal > 0) {
      setMenuOpen(true);
    }
  }, [menuOpenSignal]);

  useEffect(() => {
    if (historyOpenSignal > 0 && isAuthenticated) {
      setHistoryOpen(true);
    }
  }, [historyOpenSignal, isAuthenticated]);

  // Auto-size textarea without truncating long pasted text.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [inputValue, historyOpen]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    function handleOutsidePointer(event) {
      if (composerRef.current && !composerRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handleOutsidePointer);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  function updateDraft(nextText) {
    if (isDraftControlled) {
      onDraftChange(nextText);
    } else {
      setLocalDraft(nextText);
    }
  }

  function submitText(
    text,
    { command = null, allowWhileLoading = false, clearDraft = false } = {}
  ) {
    const raw = String(text ?? "");
    const clean = raw.trim();
    if ((!clean && !command) || (loading && !allowWhileLoading)) return;
    // Preserve exact user text (do not truncate); clear draft ONLY when the user sent it.
    onSendMessage?.(clearDraft ? raw : clean, { command });
    if (clearDraft) {
      updateDraft("");
    }
  }

  function handleCommandTap(cmd) {
    setMenuOpen(false);
    // Never delete the user's unsent draft when tapping a Menu command.
    submitText(cmd.label, {
      command: cmd.id,
      allowWhileLoading: Boolean(cmd.isEmergency),
      clearDraft: false,
    });
  }

  function handleQuickReplyTap(reply) {
    if (!reply) return;
    // Never delete the user's unsent draft when tapping a quick-reply button.
    onQuickReply?.(reply);
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitText(inputValue, { clearDraft: true });
  }

  function handleTextareaKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!loading && inputValue.trim() !== "") {
        submitText(inputValue, { clearDraft: true });
      }
    }
  }

  function toggleMsgSteps(id) {
    setOpenStepsByMsg((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function startRename(chat) {
    setConfirmDeleteId(null);
    setEditingChatId(chat.id);
    setEditingTitle(chat.title || "");
  }

  function cancelRename() {
    setEditingChatId(null);
    setEditingTitle("");
  }

  function commitRename(chatId) {
    const clean = editingTitle.trim();
    if (clean) {
      onRenameChat?.(chatId, clean);
    }
    setEditingChatId(null);
    setEditingTitle("");
  }

  const filteredChats = filterChats(savedChats, historySearch);

  // Determine the latest quick-reply buttons to display beneath the conversation.
  const lastAssistantMsg = [...messages]
    .reverse()
    .find((m) => m.role === "assistant");
  const activeQuickReplies =
    Array.isArray(lastAssistantMsg?.quickReplies) &&
    lastAssistantMsg.quickReplies.length > 0
      ? lastAssistantMsg.quickReplies
      : PRIMARY_QUICK_REPLIES;

  return (
    <section
      className="ds-ai-panel"
      role="dialog"
      aria-label="AlertX AI"
    >
      <div className="ds-ai-head">
        <div className="ds-ai-title-row">
          <Sparkles size={16} strokeWidth={2} className="ds-ai-icon" aria-hidden="true" />
          <h2 className="ds-ai-title">AlertX AI</h2>
        </div>
        <div className="ds-ai-head-actions">
          {isAuthenticated && (
            <button
              type="button"
              className={`ds-ai-head-btn ${historyOpen ? "active" : ""}`}
              onClick={() => {
                setHistoryOpen((prev) => !prev);
                setConfirmDeleteId(null);
                cancelRename();
              }}
              aria-label={historyOpen ? "Back to chat" : "Chat history"}
              aria-pressed={historyOpen}
            >
              <History size={15} strokeWidth={2} aria-hidden="true" />
              <span>History</span>
            </button>
          )}
          <button
            type="button"
            className="ds-ai-head-btn"
            onClick={() => {
              setHistoryOpen(false);
              setConfirmDeleteId(null);
              cancelRename();
              onNewChat?.();
            }}
            aria-label="New chat"
          >
            <SquarePen size={15} strokeWidth={2} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ds-ai-close"
            onClick={onClose}
            aria-label="Close AlertX AI"
          >
            <X size={17} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {isAuthenticated && guestSavePrompt && (
        <div className="ds-ai-guest-prompt" role="status">
          <span className="ds-ai-guest-prompt-text">
            Save your guest chat to your account?
          </span>
          <div className="ds-ai-guest-prompt-actions">
            <button
              type="button"
              className="ds-ai-history-confirm-btn"
              onClick={onDiscardGuestChat}
            >
              Discard
            </button>
            <button
              type="button"
              className="ds-ai-history-confirm-btn ds-ai-history-confirm-btn--primary"
              onClick={onSaveGuestChat}
            >
              Save
            </button>
          </div>
        </div>
      )}

      {storageError && (
        <div className="ds-ai-storage-alert" role="alert">
          <AlertTriangle size={14} strokeWidth={2.2} aria-hidden="true" />
          <span className="ds-ai-storage-alert-text">{storageError}</span>
          {onDismissStorageError && (
            <button
              type="button"
              className="ds-ai-storage-alert-close"
              onClick={onDismissStorageError}
              aria-label="Dismiss storage warning"
            >
              <X size={13} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {isAuthenticated && historyOpen ? (
        <div className="ds-ai-history" aria-label="Saved chats">
          <div className="ds-ai-history-toolbar">
            <div className="ds-ai-history-search-wrap">
              <Search size={14} strokeWidth={2} className="ds-ai-history-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="ds-ai-history-search"
                placeholder="Search chats..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                aria-label="Search chat history"
              />
            </div>
          </div>

          <div className="ds-ai-history-list">
            {filteredChats.length === 0 ? (
              <p className="ds-ai-history-empty">
                {savedChats.length === 0
                  ? "No saved chats yet. Messages auto-save after you send them."
                  : "No chats match your search."}
              </p>
            ) : (
              filteredChats.map((chat) => {
                const isActive = chat.id === activeChatId;
                const isEditing = editingChatId === chat.id;
                const isConfirmingDelete = confirmDeleteId === chat.id;
                const hasUnsentDraft = Boolean(draftsByChat[chat.id]);

                return (
                  <div
                    key={chat.id}
                    className={`ds-ai-history-item ${isActive ? "active" : ""}`}
                  >
                    {isEditing ? (
                      <div className="ds-ai-history-rename-row">
                        <input
                          type="text"
                          className="ds-ai-history-rename-input"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitRename(chat.id);
                            } else if (e.key === "Escape") {
                              cancelRename();
                            }
                          }}
                          aria-label="Rename chat title"
                          autoFocus
                        />
                        <button
                          type="button"
                          className="ds-ai-history-icon-btn ds-ai-history-icon-btn--save"
                          onClick={() => commitRename(chat.id)}
                          aria-label="Save title"
                        >
                          <Check size={14} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="ds-ai-history-icon-btn"
                          onClick={cancelRename}
                          aria-label="Cancel rename"
                        >
                          <X size={14} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="ds-ai-history-item-main">
                        <button
                          type="button"
                          className="ds-ai-history-select"
                          onClick={() => {
                            onSelectChat?.(chat.id);
                            setHistoryOpen(false);
                          }}
                        >
                          <span className="ds-ai-history-title">{chat.title}</span>
                          <span className="ds-ai-history-meta">
                            {formatChatTimestamp(chat.updatedAt || chat.createdAt)}
                            {Array.isArray(chat.messages) && chat.messages.length > 0
                              ? ` · ${chat.messages.length} msg`
                              : ""}
                            {hasUnsentDraft ? " · Draft saved" : ""}
                          </span>
                        </button>
                        <div className="ds-ai-history-item-actions">
                          <button
                            type="button"
                            className="ds-ai-history-icon-btn"
                            onClick={() => startRename(chat)}
                            aria-label={`Rename ${chat.title}`}
                          >
                            <Pencil size={13} strokeWidth={2} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="ds-ai-history-icon-btn ds-ai-history-icon-btn--delete"
                            onClick={() => {
                              cancelRename();
                              setConfirmDeleteId(chat.id);
                            }}
                            aria-label={`Delete ${chat.title}`}
                          >
                            <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                    {isConfirmingDelete && (
                      <div className="ds-ai-history-confirm" role="alertdialog" aria-label="Confirm delete chat">
                        <span>Delete this chat?</span>
                        <div className="ds-ai-history-confirm-actions">
                          <button
                            type="button"
                            className="ds-ai-history-confirm-btn"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="ds-ai-history-confirm-btn ds-ai-history-confirm-btn--danger"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteChat?.(chat.id);
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="ds-ai-messages">
            {messages.length === 0 && !loading && !error && (
              <p className="ds-ai-empty">{AI_WELCOME_NOTE}</p>
            )}

            {messages.map((msg) => {
              const stepsList = Array.isArray(msg.progressSteps) ? msg.progressSteps : [];
              const expanded = Boolean(openStepsByMsg[msg.id]);

              return (
                <div
                  key={msg.id}
                  className={`ds-ai-msg ds-ai-msg--${msg.role}`}
                >
                  {msg.role === "assistant" &&
                    Array.isArray(msg.warnings) &&
                    msg.warnings.length > 0 && (
                      <div className="ds-ai-warnings" role="alert">
                        {msg.warnings.map((w, i) => (
                          <div key={`${msg.id}-w-${i}`} className="ds-ai-warning-item">
                            <AlertTriangle size={13} strokeWidth={2.2} aria-hidden="true" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                  {renderMessageBody(msg.text)}

                  {msg.role === "assistant" &&
                    Array.isArray(msg.actions) &&
                    msg.actions.length > 0 && (
                      <MessageActionButtons
                        msgId={msg.id}
                        actions={msg.actions}
                        sampleNotice={msg.sampleNotice || null}
                        onActionClick={onActionClick}
                      />
                    )}

                  {msg.role === "assistant" && stepsList.length > 0 && (
                    <div className="ds-ai-steps-collapse">
                      <button
                        type="button"
                        className="ds-ai-steps-toggle"
                        aria-expanded={expanded}
                        onClick={() => toggleMsgSteps(msg.id)}
                      >
                        {expanded ? (
                          <ChevronDown size={13} strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={13} strokeWidth={2.2} aria-hidden="true" />
                        )}
                        <span>View steps ({stepsList.length})</span>
                      </button>
                      {expanded && (
                        <div className="ds-ai-progress-list" role="list" aria-label="Completed steps">
                          {stepsList.map((step) => (
                            <ProgressStepRow key={`${msg.id}-${step.id}`} step={step} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="ds-ai-live-steps" role="status" aria-live="polite">
                {liveSteps.length === 0 ? (
                  <div className="ds-ai-loading">
                    <Loader2 size={14} strokeWidth={2} className="ds-spin" aria-hidden="true" />
                    <span>Starting…</span>
                  </div>
                ) : (
                  <div className="ds-ai-progress-list" role="list" aria-label="Live progress steps">
                    {liveSteps.map((step) => (
                      <ProgressStepRow key={step.id} step={step} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="ds-ai-error-box" role="alert">
                <p className="ds-ai-error-text">{error}</p>
                <button
                  type="button"
                  className="ds-ai-fallback-btn"
                  onClick={onOpenShelterList}
                >
                  Open shelter list
                </button>
              </div>
            )}

            {!loading && activeQuickReplies.length > 0 && (
              <div className="ds-ai-quick-replies" aria-label="Quick replies">
                {activeQuickReplies.map((reply) => (
                  <button
                    key={reply.id}
                    type="button"
                    className={`ds-ai-quick-chip ${
                      reply.tone === "emergency"
                        ? "ds-ai-quick-chip--emergency"
                        : reply.tone === "location"
                          ? "ds-ai-quick-chip--location"
                          : ""
                    }`}
                    onClick={() => handleQuickReplyTap(reply)}
                  >
                    {reply.tone === "emergency" && (
                      <PhoneCall size={13} strokeWidth={2.2} aria-hidden="true" />
                    )}
                    {reply.tone === "location" && (
                      <MapPin size={13} strokeWidth={2.2} aria-hidden="true" />
                    )}
                    <span>{reply.label}</span>
                  </button>
                ))}
              </div>
            )}

            <div ref={endRef} />
          </div>

          <div className="ds-ai-composer" ref={composerRef}>
            {menuOpen && (
              <div
                className="ds-ai-command-menu"
                role="menu"
                aria-label="AlertX AI commands"
              >
                {AI_MENU_COMMANDS.map((cmd) => {
                  const Icon = cmd.Icon;
                  const disabled = loading && !cmd.isEmergency;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      role="menuitem"
                      className={`ds-ai-command-item ${
                        cmd.isEmergency ? "ds-ai-command-item--emergency" : ""
                      }`}
                      disabled={disabled}
                      onClick={() => handleCommandTap(cmd)}
                    >
                      <Icon
                        size={16}
                        strokeWidth={2}
                        className="ds-ai-command-icon"
                        aria-hidden="true"
                      />
                      <span>{cmd.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <form className="ds-ai-form" onSubmit={handleSubmit}>
              <button
                type="button"
                className={`ds-ai-menu-btn ${menuOpen ? "open" : ""}`}
                aria-label="Menu"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                <Menu size={15} strokeWidth={2.2} aria-hidden="true" />
                <span>Menu</span>
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                className="ds-ai-input ds-ai-textarea"
                placeholder="Type a message or town..."
                value={inputValue}
                onChange={(e) => updateDraft(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
                aria-label="Message AlertX AI"
              />
              <button
                type="submit"
                className="ds-ai-send"
                disabled={loading || inputValue.trim() === ""}
                aria-label="Send message"
              >
                {loading ? (
                  <Loader2 size={16} strokeWidth={2} className="ds-spin" aria-hidden="true" />
                ) : (
                  <Send size={16} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </form>
          </div>
        </>
      )}
    </section>
  );
}
