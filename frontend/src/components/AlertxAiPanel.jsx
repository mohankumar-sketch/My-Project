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
} from "lucide-react";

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
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;
  const hasStructure = lines.some(
    (l) => l.startsWith("•") || l.startsWith("- ") || /^\*\*[^*]+\*\*$/.test(l)
  );
  if (!hasStructure) {
    return <p className="ds-ai-msg-text">{text}</p>;
  }

  return (
    <div className="ds-ai-msg-structured">
      {lines.map((line, i) => {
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

export default function AlertxAiPanel({
  messages = [],
  liveSteps = [],
  loading = false,
  error = null,
  menuOpenSignal = 0,
  onSendMessage,
  onOpenShelterList,
  onClose,
}) {
  const [input, setInput] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [openStepsByMsg, setOpenStepsByMsg] = useState({});
  const endRef = useRef(null);
  const composerRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages, liveSteps, loading, error]);

  useEffect(() => {
    if (menuOpenSignal > 0) {
      setMenuOpen(true);
    }
  }, [menuOpenSignal]);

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

  function submitText(text, { command = null, allowWhileLoading = false } = {}) {
    const clean = String(text || "").trim();
    if ((!clean && !command) || (loading && !allowWhileLoading)) return;
    onSendMessage?.(clean, { command });
    setInput("");
  }

  function handleCommandTap(cmd) {
    setMenuOpen(false);
    submitText(cmd.label, {
      command: cmd.id,
      allowWhileLoading: Boolean(cmd.isEmergency),
    });
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitText(input);
  }

  function toggleMsgSteps(id) {
    setOpenStepsByMsg((prev) => ({ ...prev, [id]: !prev[id] }));
  }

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
        <button
          type="button"
          className="ds-ai-close"
          onClick={onClose}
          aria-label="Close AlertX AI"
        >
          <X size={17} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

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

          <input
            type="text"
            className="ds-ai-input"
            placeholder="Type a message or town..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
            aria-label="Message AlertX AI"
          />
          <button
            type="submit"
            className="ds-ai-send"
            disabled={loading || input.trim() === ""}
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
    </section>
  );
}
