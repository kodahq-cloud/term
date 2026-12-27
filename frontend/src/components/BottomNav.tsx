import { useState } from "react";
import { useI18n } from "../i18n";
import { isProActive } from "../sync";
import type { Nav, Session, Workspace } from "../types";
import { Icon } from "./Icon";
import { NAV_ITEMS } from "./Sidebar";

interface Props {
  nav: Nav;
  onNav: (n: Nav) => void;
  session: Session;
  workspaces: Workspace[];
  activeId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (name: string) => void;
  onSearch: () => void;
  onOpenSettings: () => void;
  onOpenUpgrade: () => void;
  onLogout: () => void;
}

const PRIMARY_IDS: Nav[] = ["hosts", "sftp", "keychain", "snippets"];

export default function BottomNav({
  nav,
  onNav,
  session,
  workspaces,
  activeId,
  onSelectWorkspace,
  onCreateWorkspace,
  onSearch,
  onOpenSettings,
  onOpenUpgrade,
  onLogout,
}: Props) {
  const { t } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);
  const [creatingWs, setCreatingWs] = useState(false);
  const [wsName, setWsName] = useState("");

  const primaryItems = NAV_ITEMS.filter((i) => PRIMARY_IDS.includes(i.id));
  const extraItems = NAV_ITEMS.filter((i) => !PRIMARY_IDS.includes(i.id));
  const moreActive = !PRIMARY_IDS.includes(nav);
  const isPro = isProActive(session.user);

  const navigate = (target: Nav) => {
    setMoreOpen(false);
    onNav(target);
  };

  const submitWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    onCreateWorkspace(wsName.trim());
    setWsName("");
    setCreatingWs(false);
    setMoreOpen(false);
  };

  return (
    <>
      <nav className="bottom-nav" aria-label="Primary navigation">
        {primaryItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`bottom-nav-item ${nav === item.id ? "active" : ""}`}
            onClick={() => navigate(item.id)}
          >
            <Icon name={item.icon} size={20} />
            <span>{t(item.labelKey)}</span>
          </button>
        ))}
        <button
          type="button"
          className={`bottom-nav-item ${moreOpen || moreActive ? "active" : ""}`}
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
        >
          <Icon name="settings" size={20} />
          <span>Menu</span>
        </button>
      </nav>

      {moreOpen && (
        <div
          className="mobile-sheet-backdrop"
          onClick={() => {
            setMoreOpen(false);
            setCreatingWs(false);
          }}
        >
          <div className="mobile-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="mobile-sheet-handle" />

            <div className="mobile-sheet-user">
              <div className="avatar">{(session.user.name || "?").charAt(0).toUpperCase()}</div>
              <div className="mobile-sheet-user-meta">
                <div className="dropdown-head-row">
                  <span className="dropdown-user-name strong">{session.user.name}</span>
                  <span className={`plan-badge ${isPro ? "pro" : "free"}`}>
                    {isPro ? t("settings.users.planPro") : t("settings.users.planFree")}
                  </span>
                </div>
                <div className="muted mono truncate">{session.user.email}</div>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setMoreOpen(false);
                  onSearch();
                }}
                aria-label={t("topbar.searchSnippets")}
              >
                <Icon name="search" size={18} />
              </button>
            </div>

            <div className="mobile-sheet-section">
              <div className="mobile-sheet-label">{t("nav.workspace")}</div>
              <div className="mobile-sheet-ws">
                {workspaces.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`mobile-ws-chip ${w.id === activeId ? "active" : ""}`}
                    onClick={() => {
                      onSelectWorkspace(w.id);
                      setMoreOpen(false);
                    }}
                  >
                    <Icon name="building" size={14} />
                    <span>{w.name}</span>
                  </button>
                ))}
                {creatingWs ? (
                  <form className="mobile-ws-form" onSubmit={submitWorkspace}>
                    <input
                      autoFocus
                      placeholder={t("nav.workspaceNamePlaceholder")}
                      value={wsName}
                      onChange={(e) => setWsName(e.target.value)}
                    />
                    <button type="submit" className="btn primary sm">
                      <Icon name="plus" size={14} />
                    </button>
                  </form>
                ) : (
                  <button type="button" className="mobile-ws-chip add" onClick={() => setCreatingWs(true)}>
                    <Icon name="plus" size={14} />
                    <span>{t("nav.createWorkspace")}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="mobile-sheet-grid">
              {extraItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`mobile-sheet-action ${nav === item.id ? "active" : ""}`}
                  onClick={() => navigate(item.id)}
                >
                  <Icon name={item.icon} size={18} />
                  <span>{t(item.labelKey)}</span>
                </button>
              ))}
              <button
                type="button"
                className={`mobile-sheet-action ${nav === "help" ? "active" : ""}`}
                onClick={() => navigate("help")}
              >
                <Icon name="help" size={18} />
                <span>{t("topbar.help")}</span>
              </button>
              <button
                type="button"
                className="mobile-sheet-action"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSettings();
                }}
              >
                <Icon name="settings" size={18} />
                <span>{t("topbar.settings")}</span>
              </button>
            </div>

            <div className="mobile-sheet-footer">
              {!isPro && (
                <button
                  type="button"
                  className="btn primary block"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenUpgrade();
                  }}
                >
                  <Icon name="bolt" size={15} />
                  <span>{t("topbar.upgradeToPro")}</span>
                </button>
              )}
              <button
                type="button"
                className="btn block mobile-logout-btn"
                onClick={() => {
                  setMoreOpen(false);
                  onLogout();
                }}
              >
                <Icon name="logout" size={15} />
                <span>{t("topbar.logout")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
