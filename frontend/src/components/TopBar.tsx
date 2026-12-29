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
      className={`h-12 shrink-0 flex items-center gap-3 pl-3 ${controlsOnLeft ? "pr-4" : "pr-0"} bg-surface border-b border-border relative z-60`}
      style={dragStyle}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) ctl.toggleMaximize();
      }}
    >
      <div className="flex-1 flex items-center gap-3 h-full min-w-0" style={dragStyle}>
        {controlsOnLeft && <TrafficLights {...ctl} />}
        <div className="flex items-center gap-2.5 font-semibold text-sm tracking-[-0.01em]">
          <img className="size-7 rounded-lg border border-border" src={appIcon} alt="Koda Term" />
          <span>
            Koda <b className="text-primary">Term</b>
          </span>
        </div>
      </div>

      <div className="flex items-center justify-center" style={dragStyle}>
        {session && (
          <button
            className="bg-transparent border-0 rounded-lg size-7.5 inline-flex items-center justify-center text-muted-foreground hover:bg-hover hover:text-foreground"
            style={noDragStyle}
            onClick={onSearch}
            title={`${t("topbar.snippets")} (${isMac ? "Cmd+P" : "Ctrl+P"})`}
            aria-label={t("topbar.searchSnippets")}
          >
            <Icon name="search" size={18} />
          </button>
        )}
      </div>

      <div className="flex-1 flex items-center justify-end gap-2.5 h-full min-w-0" style={dragStyle}>
        {session && (
          <>
            {updateInfo?.hasUpdate && !isUpdateModalOpen && (
              <button
                type="button"
                className="inline-flex items-center gap-1.25 h-6.5 px-2.75 rounded-full border border-primary/45 bg-primary/16 text-primary text-label font-semibold cursor-pointer whitespace-nowrap transition-colors hover:border-primary/70 hover:bg-primary/26"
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
                className="inline-flex items-center gap-1.25 h-6.5 px-2.75 rounded-full border border-warning/45 bg-gradient-to-br from-promo-start/20 to-promo-end/16 text-warning text-label font-semibold cursor-pointer whitespace-nowrap transition-colors hover:border-promo-start/75 hover:from-promo-start/30 hover:to-promo-end/24"
                style={noDragStyle}
                onClick={() => onOpenUpgrade?.()}
                title={t("topbar.upgradeToProTitle")}
              >
                <Icon name="bolt" size={13} />
                <span>{t("topbar.upgradeToPro")}</span>
              </button>
            )}
            <span className="inline-flex items-center gap-1.5 py-0.75 px-2.5 rounded-full text-label font-semibold bg-success/10 border border-success/30 text-success">
              <span className="size-2 rounded-full bg-success shrink-0 inline-block" /> {t("topbar.online")}
            </span>
            <div className="relative" ref={ref} style={noDragStyle}>
              <button
                className="size-7 rounded-full border border-border bg-primary/14 text-primary font-bold hover:border-primary"
                onClick={() => setMenu((m) => !m)}
                aria-label={t("topbar.accountMenu")}
              >
                {(session.user.name || "?").charAt(0).toUpperCase()}
              </button>
              {menu && (
                <div className="absolute right-0 top-[calc(100%+6px)] min-w-55 bg-surface border border-border rounded-[10px] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)] z-70">
                  <div className="px-2.5 pt-2 pb-2.5 border-b border-border mb-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="overflow-hidden text-ellipsis whitespace-nowrap font-semibold">{session.user.name}</span>
                      <span
                        className={`py-0.5 px-1.5 rounded-[5px] text-3xs font-bold tracking-[0.04em] shrink-0 ${
                          isProActive(session.user)
                            ? "bg-success/15 text-success border border-success/30"
                            : "bg-muted text-muted-foreground border border-border-strong"
                        }`}
                      >
                        {isProActive(session.user) ? t("settings.users.planPro") : t("settings.users.planFree")}
                      </span>
                    </div>
                    <div className="text-muted-foreground font-mono">{session.user.email}</div>
                  </div>
                  {onOpenSettings && (
                    <button
                      className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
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
                      className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                      onClick={() => {
                        setMenu(false);
                        onOpenHelp();
                      }}
                    >
                      <Icon name="help" /> {t("topbar.help")}
                    </button>
                  )}
                  <div className="h-px bg-border my-1.5" />
                  <button
                    className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                    onClick={onLogout}
                  >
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
