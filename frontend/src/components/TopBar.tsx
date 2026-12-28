import { useEffect, useRef, useState } from "react";
import appIcon from "../assets/icon.png";
import { useI18n } from "../i18n";
import type { Session } from "../types";
import { isProActive } from "../sync";
import { Icon } from "./Icon";
import { controlsOnLeft, dragStyle, isMac, noDragStyle, TrafficLights, useWindowControls, WinControls } from "./WindowControls";

interface Props {
  session: Session | null;
  onSearch: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
  onOpenUpgrade?: () => void;
  onOpenUpdate?: () => void;
  updateInfo?: { hasUpdate?: boolean; latestVersion?: string } | null;
  isUpdateModalOpen?: boolean;
  onLogout: () => void;
}

export default function TopBar({ session, onSearch, onOpenSettings, onOpenHelp, onOpenUpgrade, onOpenUpdate, updateInfo, isUpdateModalOpen, onLogout }: Props) {
  const { t } = useI18n();
  const ctl = useWindowControls();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [menu]);

  return (
    <header
      className={`topbar ${controlsOnLeft ? "" : "win"}`}
      style={dragStyle}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) ctl.toggleMaximize();
      }}
    >
      <div className="topbar-side left" style={dragStyle}>
        {controlsOnLeft && <TrafficLights {...ctl} />}
        <div className="brand">
          <img src={appIcon} alt="Koda Term" />
          <span>
            Koda <b>Term</b>
          </span>
        </div>
      </div>

      <div className="topbar-center" style={dragStyle}>
        {session && (
          <button
            className="icon-btn"
            style={noDragStyle}
            onClick={onSearch}
            title={`${t("topbar.snippets")} (${isMac ? "Cmd+P" : "Ctrl+P"})`}
            aria-label={t("topbar.searchSnippets")}
          >
            <Icon name="search" size={18} />
          </button>
        )}
      </div>

      <div className="topbar-side right" style={dragStyle}>
        {session && (
          <>
            {updateInfo?.hasUpdate && !isUpdateModalOpen && (
              <button
                type="button"
                className="update-available-btn"
                style={noDragStyle}
                onClick={() => onOpenUpdate?.()}
                title={`Update ${updateInfo.latestVersion || ""} available`}
              >
                <Icon name="download" size={13} />
                <span>Update {updateInfo.latestVersion || ""}</span>
              </button>
            )}
            {!isProActive(session.user) && (
              <button
                type="button"
                className="upgrade-pro-btn"
                style={noDragStyle}
                onClick={() => onOpenUpgrade?.()}
                title={t("topbar.upgradeToProTitle")}
              >
                <Icon name="bolt" size={13} />
                <span>{t("topbar.upgradeToPro")}</span>
              </button>
            )}
            <span className="pill online"><span className="dot connected" /> {t("topbar.online")}</span>
            <div className="user-menu" ref={ref} style={noDragStyle}>
              <button className="avatar" onClick={() => setMenu((m) => !m)} aria-label={t("topbar.accountMenu")}>
                {(session.user.name || "?").charAt(0).toUpperCase()}
              </button>
              {menu && (
                <div className="dropdown">
                  <div className="dropdown-head">
                    <div className="dropdown-head-row">
                      <span className="dropdown-user-name strong">{session.user.name}</span>
                      <span className={`plan-badge ${isProActive(session.user) ? "pro" : "free"}`}>
                        {isProActive(session.user) ? t("settings.users.planPro") : t("settings.users.planFree")}
                      </span>
                    </div>
                    <div className="muted mono">{session.user.email}</div>
                  </div>
                  {onOpenSettings && (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onOpenSettings();
                      }}
                    >
                      <Icon name="settings" /> {t("topbar.settings")}
                    </button>
                  )}
                  {onOpenHelp && (
                    <button
                      onClick={() => {
                        setMenu(false);
                        onOpenHelp();
                      }}
                    >
                      <Icon name="help" /> {t("topbar.help")}
                    </button>
                  )}
                  <div className="sep" />
                  <button onClick={onLogout}>
                    <Icon name="logout" /> {t("topbar.logout")}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
        {!controlsOnLeft && <WinControls {...ctl} />}
      </div>
    </header>
  );
}
