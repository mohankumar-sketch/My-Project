import { LocateFixed, Megaphone, Drone } from "lucide-react";

const BUTTONS = [
  { key: "location", label: "My location", Icon: LocateFixed },
  { key: "broadcast", label: "Alerts broadcast", Icon: Megaphone },
  { key: "drone", label: "Drone reconnaissance", Icon: Drone },
];

export default function FloatingControls({ activeKey = null, onToggle }) {
  return (
    <div className="ds-floating-controls" role="toolbar" aria-label="Map tools">
      {BUTTONS.map(({ key, label, Icon }) => {
        const isActive = activeKey === key;
        return (
          <button
            key={key}
            type="button"
            className={`ds-float-btn ${isActive ? "active" : ""}`}
            aria-label={label}
            aria-pressed={isActive}
            onClick={() => onToggle?.(key)}
          >
            <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
