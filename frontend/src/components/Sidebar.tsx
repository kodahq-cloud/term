import { useEffect, useRef, useState } from "react";
import appIcon from "../assets/icon.png";
import { useI18n } from "../i18n";
import type { Nav, Workspace } from "../types";
import { Icon, IconName } from "./Icon";

interface Props {
  nav: Nav;
  onNav: (n: Nav) => void;
  workspaces: Workspace[];
  activeId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (name: string) => void;
}

export const NAV_ITEMS: { id: Nav; labelKey: string; icon: IconName }[] = [
  { id: "hosts", labelKey: "nav.hosts", icon: "server" },
  { id: "sftp", labelKey: "nav.sftp", icon: "sftp" },
  { id: "keychain", labelKey: "nav.keychain", icon: "key" },
  { id: "port-forwarding", labelKey: "nav.portForwarding", icon: "portfwd" },
  { id: "snippets", labelKey: "nav.snippets", icon: "braces" },
  { id: "known-hosts", labelKey: "nav.knownHosts", icon: "fingerprint" },
  { id: "workspace", labelKey: "nav.workspace", icon: "building" },
  { id: "invoices", labelKey: "nav.invoices", icon: "receipt" },
];

const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 420;
const SIDEBAR_DEFAULT = 240;
const SIDEBAR_STORAGE_KEY = "koda-term:sidebar-width";

function readSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(n)));
  } catch {
    // ignore storage errors
  }
  return SIDEBAR_DEFAULT;
}

export default function Sidebar({ nav, onNav, workspaces, activeId, onSelectWorkspace, onCreateWorkspace }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [width, setWidth] = useState<number>(readSidebarWidth);
  const [resizing, setResizing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = workspaces.find((w) => w.id === activeId);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(width));
    } catch {
      // ignore storage errors
    }
  }, [width]);

  const startResize = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      const next = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(startWidth + (ev.clientX - startX))));
      setWidth(next);
    };
    const onUp = () => {
      setResizing(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onCreateWorkspace(name.trim());
    setName("");
    setCreating(false);
    setOpen(false);
  };

  return (
    <aside className="relative shrink-0 bg-surface border-r border-border flex flex-col" style={{ width }}>
      <div className="relative p-3 border-b border-border" ref={ref}>
        <button
          className="w-full flex items-center gap-2.5 p-1.5 bg-transparent border-0 rounded-[10px] text-left text-muted-foreground hover:bg-background hover:text-foreground"
          onClick={() => setOpen((o) => !o)}
        >
          <span className="size-9.5 rounded-[10px] border border-border bg-background flex items-center justify-center overflow-hidden shrink-0">
            <img className="size-7 object-cover rounded-md" src={appIcon} alt="" />
          </span>
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-foreground font-bold text-ui whitespace-nowrap overflow-hidden text-ellipsis">{active?.name ?? t("nav.workspace")}</span>
            <span className="text-2xs text-muted-foreground font-mono">{t("nav.workspace")}</span>
          </span>
          <Icon name="unfold" size={18} />
        </button>
        {open && (
          <div className="absolute left-3 right-3 top-[calc(100%-6px)] bg-surface border border-border rounded-[10px] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)] z-70">
            {workspaces.map((w) => (
              <button
                key={w.id}
                className={`w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14 ${
                  w.id === activeId ? "bg-primary/14 text-primary" : ""
                }`}
                onClick={() => { onSelectWorkspace(w.id); setOpen(false); }}
              >
                <Icon name="building" /> {w.name}
              </button>
            ))}
            <div className="h-px bg-border my-1.5" />
            {creating ? (
              <form className="p-1" onSubmit={submit}>
                <input autoFocus placeholder={t("nav.workspaceNamePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} />
              </form>
            ) : (
              <button
                className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                onClick={() => setCreating(true)}
              >
                <Icon name="plus" /> {t("nav.createWorkspace")}
              </button>
            )}
          </div>
        )}
      </div>

      <nav className="py-2.5 px-2 flex flex-col gap-0.5">
        {NAV_ITEMS.map((i) => (
          <button
            key={i.id}
            className={`flex items-center gap-2.5 py-2 px-3 rounded-lg border text-left text-xs transition-colors ${
              nav === i.id
                ? "text-foreground bg-elevated border-white/6 font-semibold"
                : "border-transparent bg-transparent text-muted-foreground hover:bg-white/5 hover:text-foreground"
            }`}
            onClick={() => onNav(i.id)}
          >
            <Icon name={i.icon} size={18} />
            <span>{t(i.labelKey)}</span>
          </button>
        ))}
      </nav>
      <div
        className={`absolute top-0 -right-[3px] bottom-0 w-1.5 cursor-col-resize z-40 transition-colors ${
          resizing ? "bg-primary opacity-65" : "bg-transparent hover:bg-primary hover:opacity-65"
        }`}
        onMouseDown={startResize}
        onDoubleClick={() => setWidth(SIDEBAR_DEFAULT)}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("nav.resizeSidebar")}
      />
    </aside>
  );
}
