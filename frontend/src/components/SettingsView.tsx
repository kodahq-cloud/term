import { useEffect } from "react";
import { TERMINAL_THEMES, type TerminalTheme } from "../themes";
import { Icon } from "./Icon";

interface Props {
  themeId: string;
  onSelectTheme: (id: string) => void;
  onClose: () => void;
}

function ThemeThumb({ theme }: { theme: TerminalTheme }) {
  const [c1, c2, c3] = theme.preview;
  const bg = theme.xterm.background ?? "#141729";
  return (
    <div
      className="theme-thumb"
      style={{
        backgroundColor: bg,
        borderColor: theme.kind === "light" ? "rgba(15, 23, 42, 0.18)" : theme.accent + "66",
      }}
      aria-hidden="true"
    >
      <div className="theme-thumb-row">
        <span style={{ backgroundColor: c2, width: "38%" }} />
        <span style={{ backgroundColor: c1, width: "54%" }} />
      </div>
      <div className="theme-thumb-row">
        <span style={{ backgroundColor: c1, width: "68%" }} />
        <span style={{ backgroundColor: c2, width: "22%" }} />
      </div>
      <div className="theme-thumb-row">
        <span style={{ backgroundColor: c3, width: "16%" }} />
        <span style={{ backgroundColor: c2, width: "30%" }} />
        <span style={{ backgroundColor: c1, width: "20%" }} />
        <span className="theme-thumb-cursor" style={{ backgroundColor: theme.accent }} />
      </div>
    </div>
  );
}

export default function SettingsView({ themeId, onSelectTheme, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="overlay settings-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="settings-modal-head">
          <h2>Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="settings-modal-body">
          <aside className="settings-modal-nav">
            <button type="button" className="settings-nav-item active">
              <Icon name="terminal" size={15} />
              <span>Themes</span>
            </button>
          </aside>

          <div className="settings-modal-content">
            <div className="settings-section-title">Themes</div>
            <div className="theme-list" role="radiogroup" aria-label="Terminal themes">
              {TERMINAL_THEMES.map((theme) => {
                const active = theme.id === themeId;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`theme-item ${active ? "active" : ""}`}
                    onClick={() => onSelectTheme(theme.id)}
                  >
                    <ThemeThumb theme={theme} />
                    <div className="theme-meta">
                      <div
                        className="theme-name"
                        style={active ? { color: theme.accent } : undefined}
                      >
                        {theme.name}
                      </div>
                      <div className="theme-sub">
                        {theme.tag ? (
                          <span style={active ? { color: theme.accent } : undefined}>
                            {theme.tag}
                          </span>
                        ) : (
                          <span>{theme.kind === "dark" ? "Dark" : "Light"}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
