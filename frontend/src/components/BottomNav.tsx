import { useState } from "react";
import { Button } from "../../../../core/ui";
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
      <nav
        className="shrink-0 flex items-stretch justify-around bg-surface border-t border-border px-1.5 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] gap-0.5 z-60"
        aria-label="Primary navigation"
      >
        {primaryItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.75 py-1.5 px-1 border-0 rounded-[10px] text-2xs transition-colors ${
              nav === item.id
                ? "text-primary bg-primary/14 font-semibold"
                : "bg-transparent text-muted-foreground font-medium"
            }`}
            onClick={() => navigate(item.id)}
          >
            <Icon name={item.icon} size={20} />
            <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{t(item.labelKey)}</span>
          </button>
        ))}
        <button
          type="button"
          className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.75 py-1.5 px-1 border-0 rounded-[10px] text-2xs transition-colors ${
            moreOpen || moreActive
              ? "text-primary bg-primary/14 font-semibold"
              : "bg-transparent text-muted-foreground font-medium"
          }`}
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
        >
          <Icon name="settings" size={20} />
          <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">Menu</span>
        </button>
      </nav>

      {moreOpen && (
        <div
          className="fixed inset-0 bg-black/65 flex items-end justify-center z-90"
          onClick={() => {
            setMoreOpen(false);
            setCreatingWs(false);
          }}
        >
          <div
            className="w-full max-h-[82vh] overflow-y-auto bg-surface border-t border-border rounded-t-[18px] px-4 pt-2.5 pb-[max(18px,env(safe-area-inset-bottom))] flex flex-col gap-3.5 shadow-[0_-10px_40px_rgba(0,0,0,0.5)]"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="w-10 h-1 rounded-full bg-border mx-auto" />

            <div className="flex items-center gap-3 pb-3 border-b border-border">
              <div className="size-7 rounded-full border border-border bg-primary/14 text-primary font-bold flex items-center justify-center shrink-0">
                {(session.user.name || "?").charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap font-semibold">{session.user.name}</span>
                  <span
                    className={`py-0.5 px-1.5 rounded-[5px] text-3xs font-bold tracking-[0.04em] shrink-0 ${
                      isPro
                        ? "bg-success/15 text-success border border-success/30"
                        : "bg-muted text-muted-foreground border border-border-strong"
                    }`}
                  >
                    {isPro ? t("settings.users.planPro") : t("settings.users.planFree")}
                  </span>
                </div>
                <div className="text-muted-foreground font-mono truncate">{session.user.email}</div>
              </div>
              <button
                type="button"
                className="bg-transparent border-0 rounded-lg size-7.5 inline-flex items-center justify-center text-muted-foreground hover:bg-hover hover:text-foreground"
                onClick={() => {
                  setMoreOpen(false);
                  onSearch();
                }}
                aria-label={t("topbar.searchSnippets")}
              >
                <Icon name="search" size={18} />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <div className="text-label font-semibold text-muted-foreground uppercase tracking-[0.04em]">{t("nav.workspace")}</div>
              <div className="flex flex-wrap gap-2">
                {workspaces.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`inline-flex items-center gap-1.5 py-1.5 px-2.5 rounded-full border text-xs ${
                      w.id === activeId
                        ? "border-primary bg-primary/14 text-primary font-semibold"
                        : "border-border bg-elevated text-foreground"
                    }`}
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
                  <form className="flex items-center gap-1.5 w-full" onSubmit={submitWorkspace}>
                    <input
                      autoFocus
                      className="flex-1 min-w-0"
                      placeholder={t("nav.workspaceNamePlaceholder")}
                      value={wsName}
                      onChange={(e) => setWsName(e.target.value)}
                    />
                    <Button type="submit" size="sm">
                      <Icon name="plus" size={14} />
                    </Button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 py-1.5 px-2.5 rounded-full border border-border bg-elevated text-muted-foreground text-xs"
                    onClick={() => setCreatingWs(true)}
                  >
                    <Icon name="plus" size={14} />
                    <span>{t("nav.createWorkspace")}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {extraItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`flex items-center gap-2.5 p-3 rounded-[10px] border text-ui font-medium text-left ${
                    nav === item.id
                      ? "border-primary bg-primary/14 text-primary"
                      : "border-border bg-elevated text-foreground"
                  }`}
                  onClick={() => navigate(item.id)}
                >
                  <Icon name={item.icon} size={18} />
                  <span>{t(item.labelKey)}</span>
                </button>
              ))}
              <button
                type="button"
                className={`flex items-center gap-2.5 p-3 rounded-[10px] border text-ui font-medium text-left ${
                  nav === "help"
                    ? "border-primary bg-primary/14 text-primary"
                    : "border-border bg-elevated text-foreground"
                }`}
                onClick={() => navigate("help")}
              >
                <Icon name="help" size={18} />
                <span>{t("topbar.help")}</span>
              </button>
              <button
                type="button"
                className="flex items-center gap-2.5 p-3 rounded-[10px] border border-border bg-elevated text-foreground text-ui font-medium text-left"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSettings();
                }}
              >
                <Icon name="settings" size={18} />
                <span>{t("topbar.settings")}</span>
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              {!isPro && (
                <Button
                  className="w-full"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenUpgrade();
                  }}
                >
                  <Icon name="bolt" size={15} />
                  <span>{t("topbar.upgradeToPro")}</span>
                </Button>
              )}
              <Button
                variant="outline"
                className="w-full text-destructive border-destructive/35 hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  setMoreOpen(false);
                  onLogout();
                }}
              >
                <Icon name="logout" size={15} />
                <span>{t("topbar.logout")}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
