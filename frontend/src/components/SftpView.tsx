import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "../../../../core/ui";
import {
  listHosts,
  sftpConnectHost,
  sftpDeleteLocal,
  sftpDeleteRemote,
  sftpDisconnectHost,
  sftpListLocal,
  sftpListRemote,
  sftpMkdirLocal,
  sftpMkdirRemote,
  sftpRenameLocal,
  sftpRenameRemote,
  sftpTransferFile,
  type SftpFileEntry,
} from "../db";
import type { Host } from "../types";
import { useI18n } from "../i18n";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import { Icon } from "./Icon";
import { ConfirmModal } from "./Modals";

interface Props {
  workspaceId: string;
  isActive: boolean;
}

type PaneTarget =
  | { kind: "none" }
  | { kind: "local" }
  | { kind: "remote"; hostId: string; hostName: string; sessionId: string };

interface PaneState {
  target: PaneTarget;
  path: string;
  sep: string;
  entries: SftpFileEntry[];
  selected: string[];
  lastSelected: string | null;
  loading: boolean;
  error: string | null;
  filter: string;
  showFilter: boolean;
  history: string[];
}

function emptyPane(target: PaneTarget): PaneState {
  return {
    target,
    path: "",
    sep: "/",
    entries: [],
    selected: [],
    lastSelected: null,
    loading: false,
    error: null,
    filter: "",
    showFilter: false,
    history: [],
  };
}

function formatSize(bytes: number, isDir: boolean): string {
  if (isDir) return "--";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function splitBreadcrumbs(fullPath: string, sep: string): { label: string; path: string }[] {
  if (!fullPath) return [];
  const normSep = sep === "\\" ? "\\" : "/";
  const parts = fullPath.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return [{ label: "/", path: "/" }];

  const crumbs: { label: string; path: string }[] = [];
  if (normSep === "\\") {
    // Windows path like C:\Users\name
    let acc = "";
    for (let i = 0; i < parts.length; i++) {
      acc = i === 0 ? parts[i] + "\\" : acc + (acc.endsWith("\\") ? "" : "\\") + parts[i];
      crumbs.push({ label: parts[i], path: acc });
    }
    return crumbs;
  }

  crumbs.push({ label: "/", path: "/" });
  let acc = "";
  for (const part of parts) {
    acc += "/" + part;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

function parentDir(fullPath: string, sep: string): string {
  if (!fullPath) return "";
  if (sep === "\\") {
    const cleaned = fullPath.replace(/[\\]+$/, "");
    const idx = cleaned.lastIndexOf("\\");
    if (idx <= 2) return cleaned.slice(0, 3);
    return cleaned.slice(0, idx);
  }
  const cleaned = fullPath.replace(/\/+$/, "");
  if (cleaned === "" || cleaned === "/") return "/";
  const idx = cleaned.lastIndexOf("/");
  if (idx <= 0) return "/";
  return cleaned.slice(0, idx);
}

function joinPath(dir: string, name: string, sep: string): string {
  if (!dir) return name;
  if (dir.endsWith(sep)) return dir + name;
  return dir + sep + name;
}

function FileIcon({ isDir }: { isDir: boolean }) {
  if (isDir) {
    return (
      <svg className="shrink-0 text-primary" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M3 6a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z" />
      </svg>
    );
  }
  return (
    <svg className="shrink-0 text-muted-foreground" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  );
}

const SFTP_SPLIT_KEY = "koda-term:sftp-split-pct";
const SFTP_SPLIT_DEFAULT = 50;
const SFTP_SPLIT_MIN = 20;
const SFTP_SPLIT_MAX = 80;

function readSplitPct(): number {
  try {
    const raw = window.localStorage.getItem(SFTP_SPLIT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) return Math.min(SFTP_SPLIT_MAX, Math.max(SFTP_SPLIT_MIN, n));
  } catch {
    // ignore storage errors
  }
  return SFTP_SPLIT_DEFAULT;
}

export default function SftpView({ workspaceId, isActive }: Props) {
  const { t } = useI18n();
  const [hosts, setHosts] = useState<Host[]>([]);
  const [left, setLeft] = useState<PaneState>(() => emptyPane({ kind: "local" }));
  const [splitPct, setSplitPct] = useState<number>(readSplitPct);
  const [resizing, setResizing] = useState(false);
  const dualRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(SFTP_SPLIT_KEY, String(splitPct));
    } catch {
      // ignore storage errors
    }
  }, [splitPct]);

  const startResize = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = dualRef.current;
    if (!container) return;
    setResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.min(SFTP_SPLIT_MAX, Math.max(SFTP_SPLIT_MIN, Math.round(pct * 10) / 10)));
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
  const [right, setRight] = useState<PaneState>(() => emptyPane({ kind: "none" }));
  const [pickerSide, setPickerSide] = useState<"left" | "right" | null>(null);
  const [actionsSide, setActionsSide] = useState<"left" | "right" | null>(null);
  const [transferring, setTransferring] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ side: "left" | "right"; entries: SftpFileEntry[] } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; side: "left" | "right"; entry: SftpFileEntry | null } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ side: "left" | "right"; entry: SftpFileEntry; value: string } | null>(null);
  const [mkdirTarget, setMkdirTarget] = useState<{ side: "left" | "right"; value: string } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isActive) return;
    listHosts(workspaceId).then(setHosts).catch(console.error);
  }, [isActive, workspaceId]);

  useEffect(() => {
    if (!pickerSide && !actionsSide) return;
    const h = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setPickerSide(null);
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) setActionsSide(null);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [pickerSide, actionsSide]);

  const setPane = (side: "left" | "right", updater: (p: PaneState) => PaneState) => {
    if (side === "left") setLeft(updater);
    else setRight(updater);
  };

  const loadDir = useCallback(
    async (
      side: "left" | "right",
      target: PaneTarget,
      dir: string,
      pushHistory = false,
      opts?: { preserveView?: boolean; selectPath?: string | null },
    ) => {
      if (target.kind === "none") return;
      const preserveView = Boolean(opts?.preserveView);
      if (!preserveView) {
        setPane(side, (p) => ({ ...p, loading: true, error: null }));
      } else {
        setPane(side, (p) => ({ ...p, error: null }));
      }
      try {
        const res = target.kind === "local"
          ? await sftpListLocal(dir)
          : await sftpListRemote(target.sessionId, dir);
        const nextEntries = res.entries ?? [];
        setPane(side, (p) => {
          let nextSelected: string[] = [];
          if (opts?.selectPath !== undefined) {
            nextSelected = opts.selectPath && nextEntries.some((e) => e.path === opts.selectPath)
              ? [opts.selectPath]
              : [];
          } else if (preserveView && p.selected.length > 0) {
            const validPaths = new Set(nextEntries.map((e) => e.path));
            nextSelected = p.selected.filter((sel) => validPaths.has(sel));
          }
          const nextLast = nextSelected.length > 0
            ? (p.lastSelected && nextSelected.includes(p.lastSelected) ? p.lastSelected : nextSelected[nextSelected.length - 1])
            : null;
          return {
            ...p,
            target,
            path: res.path,
            sep: res.sep || "/",
            entries: nextEntries,
            selected: nextSelected,
            lastSelected: nextLast,
            loading: false,
            error: null,
            history: pushHistory && p.path && p.path !== res.path ? [...p.history, p.path] : p.history,
          };
        });
      } catch (err) {
        setPane(side, (p) => ({
          ...p,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [],
  );

  // Load local home directory in the left pane once mounted
  useEffect(() => {
    void loadDir("left", { kind: "local" }, "", false);
  }, [loadDir]);

  const selectTarget = async (side: "left" | "right", next: { kind: "local" } | { kind: "host"; host: Host }) => {
    setPickerSide(null);
    const current = side === "left" ? left : right;
    if (current.target.kind === "remote") {
      await sftpDisconnectHost(current.target.sessionId).catch(() => {});
    }

    if (next.kind === "local") {
      setPane(side, () => emptyPane({ kind: "local" }));
      await loadDir(side, { kind: "local" }, "", false);
      return;
    }

    setPane(side, () => ({ ...emptyPane({ kind: "none" }), loading: true, error: null }));
    try {
      const conn = await sftpConnectHost(next.host.id);
      const target: PaneTarget = {
        kind: "remote",
        hostId: next.host.id,
        hostName: conn.hostName || next.host.name,
        sessionId: conn.sessionId,
      };
      setPane(side, () => emptyPane(target));
      await loadDir(side, target, conn.homeDir, false);
    } catch (err) {
      setPane(side, () => ({
        ...emptyPane({ kind: "none" }),
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  };

  const disconnectPane = async (side: "left" | "right") => {
    setPickerSide(null);
    const current = side === "left" ? left : right;
    if (current.target.kind === "remote") {
      await sftpDisconnectHost(current.target.sessionId).catch(() => {});
    }
    setPane(side, () => emptyPane({ kind: "none" }));
  };

  const handleTransferMany = async (srcSide: "left" | "right", items: SftpFileEntry[]) => {
    if (items.length === 0) return;
    const dstSide = srcSide === "left" ? "right" : "left";
    const src = srcSide === "left" ? left : right;
    const dst = dstSide === "left" ? left : right;
    if (src.target.kind === "none" || dst.target.kind === "none" || !dst.path) {
      setNotice(t("sftp.connectBothNotice"));
      window.setTimeout(() => setNotice(null), 2600);
      return;
    }
    setTransferring(items[0].path);
    setNotice(null);
    let copiedCount = 0;
    let lastErr: string | null = null;
    try {
      for (const entry of items) {
        setTransferring(entry.path);
        try {
          await sftpTransferFile(
            src.target.kind,
            src.target.kind === "remote" ? src.target.sessionId : "",
            entry.path,
            dst.target.kind,
            dst.target.kind === "remote" ? dst.target.sessionId : "",
            dst.path,
          );
          copiedCount++;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }
      await loadDir(dstSide, dst.target, dst.path, false, { preserveView: true });
      const dstLabel = dst.target.kind === "local" ? t("common.local") : dst.target.hostName;
      if (lastErr) {
        setNotice(t("sftp.copiedPartial", { copied: copiedCount, total: items.length, target: dstLabel, err: lastErr }));
      } else if (items.length === 1) {
        setNotice(t("sftp.copiedOne", { name: items[0].name, target: dstLabel }));
      } else {
        setNotice(t("sftp.copiedMany", { count: copiedCount, target: dstLabel }));
      }
      window.setTimeout(() => setNotice(null), 2600);
    } finally {
      setTransferring(null);
    }
  };

  const handleTransfer = async (srcSide: "left" | "right", entry: SftpFileEntry) => {
    await handleTransferMany(srcSide, [entry]);
  };

  const handleMkdir = (side: "left" | "right") => {
    setActionsSide(null);
    const pane = side === "left" ? left : right;
    if (pane.target.kind === "none" || !pane.path) return;
    setMkdirTarget({ side, value: "" });
  };

  const executeMkdir = async () => {
    if (!mkdirTarget) return;
    const { side, value } = mkdirTarget;
    const trimmed = value.trim();
    if (!trimmed) return;
    setMkdirTarget(null);
    const pane = side === "left" ? left : right;
    if (pane.target.kind === "none" || !pane.path) return;
    const targetPath = joinPath(pane.path, trimmed, pane.sep);
    try {
      if (pane.target.kind === "local") await sftpMkdirLocal(targetPath);
      else await sftpMkdirRemote(pane.target.sessionId, targetPath);
      await loadDir(side, pane.target, pane.path, false, { preserveView: true, selectPath: targetPath });
    } catch (err) {
      setPane(side, (p) => ({ ...p, error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const executeRename = async () => {
    if (!renameTarget) return;
    const { side, entry, value } = renameTarget;
    const nextName = value.trim();
    if (!nextName || nextName === entry.name) {
      setRenameTarget(null);
      return;
    }
    setRenameTarget(null);
    const pane = side === "left" ? left : right;
    if (pane.target.kind === "none") return;
    const dir = parentDir(entry.path, pane.sep);
    const newPath = joinPath(dir, nextName, pane.sep);
    try {
      if (pane.target.kind === "local") await sftpRenameLocal(entry.path, newPath);
      else await sftpRenameRemote(pane.target.sessionId, entry.path, newPath);
      await loadDir(side, pane.target, pane.path, false, { preserveView: true, selectPath: newPath });
    } catch (err) {
      setPane(side, (p) => ({ ...p, error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const handleDeleteMany = (side: "left" | "right", items: SftpFileEntry[]) => {
    const pane = side === "left" ? left : right;
    if (pane.target.kind === "none" || items.length === 0) return;
    setConfirmDelete({ side, entries: items });
  };

  const handleDelete = (side: "left" | "right", entry: SftpFileEntry) => {
    handleDeleteMany(side, [entry]);
  };

  const executeDelete = async () => {
    if (!confirmDelete) return;
    const { side, entries } = confirmDelete;
    setConfirmDelete(null);
    const pane = side === "left" ? left : right;
    if (pane.target.kind === "none") return;
    try {
      for (const entry of entries) {
        if (pane.target.kind === "local") await sftpDeleteLocal(entry.path);
        else await sftpDeleteRemote(pane.target.sessionId, entry.path);
      }
      await loadDir(side, pane.target, pane.path, false, { preserveView: true });
    } catch (err) {
      setPane(side, (p) => ({ ...p, error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const handleRowSelect = (
    e: React.MouseEvent,
    side: "left" | "right",
    filtered: SftpFileEntry[],
    entry: SftpFileEntry,
  ) => {
    const isToggle = e.metaKey || e.ctrlKey;
    const isRange = e.shiftKey;
    setPane(side, (p) => {
      if (isRange && p.lastSelected) {
        const start = filtered.findIndex((item) => item.path === p.lastSelected);
        const end = filtered.findIndex((item) => item.path === entry.path);
        if (start !== -1 && end !== -1) {
          const [from, to] = start < end ? [start, end] : [end, start];
          const rangePaths = filtered.slice(from, to + 1).map((item) => item.path);
          const merged = isToggle ? Array.from(new Set([...p.selected, ...rangePaths])) : rangePaths;
          return { ...p, selected: merged };
        }
      }
      if (isToggle) {
        const exists = p.selected.includes(entry.path);
        const next = exists ? p.selected.filter((x) => x !== entry.path) : [...p.selected, entry.path];
        return { ...p, selected: next, lastSelected: entry.path };
      }
      return { ...p, selected: [entry.path], lastSelected: entry.path };
    });
  };

  const renderHostPicker = (side: "left" | "right", pane: PaneState) => (
    <div
      className="absolute left-0 top-[calc(100%+6px)] min-w-60 max-h-75 overflow-y-auto bg-surface border border-border rounded-[10px] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)] z-70"
      ref={pickerRef}
    >
      <button
        className={`w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14 ${
          pane.target.kind === "local" ? "bg-primary/14 text-primary" : ""
        }`}
        onClick={() => void selectTarget(side, { kind: "local" })}
      >
        <Icon name="folder" size={14} /> {t("common.local")}
      </button>
      {hosts.length > 0 && <div className="h-px bg-border my-1.5" />}
      {hosts.length === 0 ? (
        <div className="py-2 px-2.5 text-xs text-muted-foreground">{t("sftp.noSavedHosts")}</div>
      ) : (
        hosts.map((h) => (
          <button
            key={h.id}
            className={`w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14 ${
              pane.target.kind === "remote" && pane.target.hostId === h.id ? "bg-primary/14 text-primary" : ""
            }`}
            onClick={() => void selectTarget(side, { kind: "host", host: h })}
          >
            <Icon name="server" size={14} />
            <span className="flex flex-col min-w-0">
              <span>{h.name}</span>
              <span className="text-muted-foreground font-mono text-label">{h.user}@{h.host}</span>
            </span>
          </button>
        ))
      )}
      {pane.target.kind === "remote" && (
        <>
          <div className="h-px bg-border my-1.5" />
          <button
            className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
            onClick={() => void disconnectPane(side)}
          >
            <Icon name="x" size={14} /> {t("common.disconnect")}
          </button>
        </>
      )}
    </div>
  );

  const leftTitle = left.target.kind === "local" ? t("common.local") : left.target.kind === "remote" ? left.target.hostName : t("sftp.selectSource");
  const rightTitle = right.target.kind === "local" ? t("common.local") : right.target.kind === "remote" ? right.target.hostName : t("sftp.selectHost");

  const renderPane = (side: "left" | "right", pane: PaneState, other: PaneState, title: string) => {
    const canTransfer = pane.target.kind !== "none" && other.target.kind !== "none" && Boolean(other.path);
    const q = pane.filter.trim().toLowerCase();
    const filtered = q ? pane.entries.filter((e) => e.name.toLowerCase().includes(q)) : pane.entries;
    const crumbs = splitBreadcrumbs(pane.path, pane.sep);
    const selectedSet = new Set(pane.selected);
    const selectedEntries = pane.entries.filter((e) => selectedSet.has(e.path));
    const singleSelected = selectedEntries.length === 1 ? selectedEntries[0] : null;

    if (pane.target.kind === "none") {
      return (
        <section className="flex flex-col min-w-0 min-h-0 items-center justify-center bg-surface">
          <div className="flex flex-col items-center text-center gap-2.5 max-w-75 p-6">
            <div className="size-11.5 rounded-xl bg-white/8 flex items-center justify-center text-foreground">
              <FileIcon isDir />
            </div>
            <h2 className="mt-1 mb-0 text-base font-semibold">{t("sftp.connectToHost")}</h2>
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("sftp.connectDesc")}</p>
            {pane.error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5 w-full text-xs text-left">{pane.error}</div>}
            <div className="relative mt-1.5">
              <Button
                variant="secondary"
                size="lg"
                className="bg-white/12 border-white/12 text-foreground hover:bg-white/18"
                disabled={pane.loading}
                onClick={() => setPickerSide((s) => (s === side ? null : side))}
              >
                {pane.loading ? t("common.connecting") : t("sftp.selectHost")}
              </Button>
              {pickerSide === side && renderHostPicker(side, pane)}
            </div>
          </div>
        </section>
      );
    }

    return (
      <section className="flex flex-col min-w-0 min-h-0 bg-background">
        <div className="flex items-center justify-between gap-2.5 py-2.5 px-3.5 bg-surface border-b border-border">
          <div className="relative">
            <button
              className="inline-flex items-center gap-2 bg-transparent border border-transparent rounded-lg py-1.25 px-2 text-foreground font-semibold text-ui hover:bg-white/6"
              onClick={() => setPickerSide((s) => (s === side ? null : side))}
            >
              <Icon name={pane.target.kind === "local" ? "folder" : "server"} size={15} />
              <span>{title}</span>
              <Icon name="chevronDown" size={13} />
            </button>
            {pickerSide === side && renderHostPicker(side, pane)}
          </div>

          <div className="flex items-center gap-1.5">
            {pane.showFilter ? (
              <div className="flex items-center gap-1.5 bg-background border border-border rounded-[7px] py-0.5 pl-2 pr-1.5">
                <Icon name="search" size={13} />
                <input
                  autoFocus
                  className="border-0 bg-transparent py-0.75 px-0.5 w-30 text-xs focus:outline-none focus:shadow-none focus:border-0"
                  placeholder={t("sftp.filterPlaceholder")}
                  value={pane.filter}
                  onChange={(e) => setPane(side, (p) => ({ ...p, filter: e.target.value }))}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  onClick={() => setPane(side, (p) => ({ ...p, filter: "", showFilter: false }))}
                >
                  <Icon name="x" size={12} />
                </Button>
              </div>
            ) : (
              <button
                className="inline-flex items-center gap-1.5 bg-transparent border border-transparent rounded-lg py-1.25 px-2 text-foreground text-xs hover:bg-white/6"
                onClick={() => setPane(side, (p) => ({ ...p, showFilter: true }))}
              >
                <Icon name="search" size={14} /> {t("sftp.filter")}
              </button>
            )}

            <div className="relative">
              <button
                className="inline-flex items-center gap-1.5 bg-transparent border border-transparent rounded-lg py-1.25 px-2 text-foreground text-xs hover:bg-white/6"
                onClick={() => setActionsSide((s) => (s === side ? null : side))}
              >
                {t("sftp.actions")}{selectedEntries.length > 1 ? ` (${selectedEntries.length})` : ""} <Icon name="chevronDown" size={13} />
              </button>
              {actionsSide === side && (
                <div
                  className="absolute right-0 top-[calc(100%+6px)] min-w-47.5 bg-surface border border-border rounded-[10px] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)] z-70"
                  ref={actionsRef}
                >
                  <button
                    className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                    onClick={() => {
                      setActionsSide(null);
                      void loadDir(side, pane.target, pane.path, false, { preserveView: true });
                    }}
                  >
                    <Icon name="refresh" size={14} /> {t("common.refresh")}
                  </button>
                  <button
                    className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                    onClick={() => handleMkdir(side)}
                  >
                    <Icon name="plus" size={14} /> {t("sftp.newFolder")}
                  </button>
                  {selectedEntries.length > 0 && canTransfer && (
                    <button
                      className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                      onClick={() => {
                        setActionsSide(null);
                        void handleTransferMany(side, selectedEntries);
                      }}
                    >
                      <Icon name="copy" size={14} />{" "}
                      {selectedEntries.length > 1
                        ? t("sftp.copyManyTo", {
                            count: selectedEntries.length,
                            target:
                              other.target.kind === "local"
                                ? t("common.local")
                                : other.target.kind === "remote"
                                  ? other.target.hostName
                                  : t("sftp.otherPane"),
                          })
                        : t("sftp.copyTo", {
                            target:
                              other.target.kind === "local"
                                ? t("common.local")
                                : other.target.kind === "remote"
                                  ? other.target.hostName
                                  : t("sftp.otherPane"),
                          })}
                    </button>
                  )}
                  {singleSelected && (
                    <button
                      className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                      onClick={() => {
                        setActionsSide(null);
                        setRenameTarget({ side, entry: singleSelected, value: singleSelected.name });
                      }}
                    >
                      <Icon name="edit" size={14} /> {t("common.rename")}
                    </button>
                  )}
                  {selectedEntries.length > 0 && (
                    <button
                      className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                      onClick={() => {
                        setActionsSide(null);
                        handleDeleteMany(side, selectedEntries);
                      }}
                    >
                      <Icon name="trash" size={14} />{" "}
                      {selectedEntries.length > 1
                        ? t("sftp.deleteSelectedMany", { count: selectedEntries.length })
                        : t("sftp.deleteSelected")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 py-2 px-3.5 border-b border-border bg-surface min-w-0">
          <button
            className="bg-transparent border-0 text-muted-foreground p-1 rounded-md inline-flex enabled:hover:bg-white/8 enabled:hover:text-foreground disabled:opacity-35 disabled:cursor-default"
            title={t("common.back")}
            disabled={pane.history.length === 0}
            onClick={() => {
              const prev = pane.history[pane.history.length - 1];
              if (!prev) return;
              setPane(side, (p) => ({ ...p, history: p.history.slice(0, -1) }));
              void loadDir(side, pane.target, prev, false);
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap min-w-0">
            {crumbs.map((c, idx) => (
              <span key={c.path} className="inline-flex items-center gap-1">
                {idx > 0 && <span className="text-muted-foreground text-ui">›</span>}
                <button
                  className={`bg-transparent border-0 py-0.5 px-1.5 rounded-[5px] text-xs hover:bg-white/8 hover:text-foreground ${
                    idx === crumbs.length - 1 ? "text-foreground font-semibold" : "text-muted-foreground"
                  }`}
                  onClick={() => void loadDir(side, pane.target, c.path, true)}
                >
                  {c.label}
                </button>
              </span>
            ))}
          </div>
        </div>

        {pane.error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5 mx-3 mt-2 mb-0 text-xs">{pane.error}</div>}

        <div
          className="flex-1 overflow-auto min-h-0"
          onContextMenu={(e) => {
            e.preventDefault();
            setCtxMenu({ x: e.clientX, y: e.clientY, side, entry: null });
          }}
        >
          <table className="w-full border-collapse text-xs select-none">
            <thead>
              <tr>
                <th className="sticky top-0 z-5 bg-background text-left font-semibold text-label text-muted-foreground py-2.25 px-3 border-b border-border">{t("sftp.col.name")}</th>
                <th className="sticky top-0 z-5 bg-background text-left font-semibold text-label text-muted-foreground py-2.25 px-3 border-b border-border">{t("sftp.col.dateModified")}</th>
                <th className="sticky top-0 z-5 bg-background text-left font-semibold text-label text-muted-foreground py-2.25 px-3 border-b border-border">{t("sftp.col.size")}</th>
                <th className="sticky top-0 z-5 bg-background text-left font-semibold text-label text-muted-foreground py-2.25 px-3 border-b border-border">{t("sftp.col.kind")}</th>
                <th className="sticky top-0 z-5 bg-background border-b border-border w-16" />
              </tr>
            </thead>
            <tbody>
              <tr
                className="hover:bg-white/4"
                onDoubleClick={() => void loadDir(side, pane.target, parentDir(pane.path, pane.sep), true)}
              >
                <td colSpan={5} className="py-1.75 px-3 border-b border-white/3 align-middle">
                  <span className="inline-flex items-center gap-2.25 min-w-0">
                    <FileIcon isDir />
                    <span>..</span>
                  </span>
                </td>
              </tr>
              {pane.loading ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground py-7 px-3 text-center">{t("common.loading")}</td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground py-7 px-3 text-center">{t("sftp.folderEmpty")}</td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const isSel = selectedSet.has(entry.path);
                  return (
                    <tr
                      key={entry.path}
                      className={`group ${isSel ? "bg-primary/14" : "hover:bg-white/4"}`}
                      onClick={(e) => handleRowSelect(e, side, filtered, entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!isSel) {
                          setPane(side, (p) => ({ ...p, selected: [entry.path], lastSelected: entry.path }));
                        }
                        setCtxMenu({ x: e.clientX, y: e.clientY, side, entry });
                      }}
                      onDoubleClick={() => {
                        if (entry.isDir) void loadDir(side, pane.target, entry.path, true);
                      }}
                    >
                      <td className="py-1.75 px-3 border-b border-white/3 align-middle">
                        <span className="inline-flex items-center gap-2.25 min-w-0">
                          <FileIcon isDir={entry.isDir} />
                          <span className="overflow-hidden text-ellipsis whitespace-nowrap max-w-60">{entry.name}</span>
                        </span>
                      </td>
                      <td className="py-1.75 px-3 border-b border-white/3 align-middle text-muted-foreground">{entry.modTime}</td>
                      <td className="py-1.75 px-3 border-b border-white/3 align-middle text-muted-foreground">{formatSize(entry.size, entry.isDir)}</td>
                      <td className="py-1.75 px-3 border-b border-white/3 align-middle text-muted-foreground">{entry.kind}</td>
                      <td className={`py-1.75 px-3 border-b border-white/3 align-middle text-right whitespace-nowrap transition-opacity ${isSel ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                        {canTransfer && (
                          <Button
                            variant="ghost"
                            size="icon"
                            title={side === "left" ? t("sftp.copyRight") : t("sftp.copyLeft")}
                            disabled={transferring === entry.path}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleTransfer(side, entry);
                            }}
                          >
                            <span className="text-ui">{side === "left" ? "→" : "←"}</span>
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="hover:text-destructive hover:bg-destructive/15"
                          title={t("common.delete")}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(side, entry);
                          }}
                        >
                          <Icon name="trash" size={13} />
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    );
  };

  return (
    <div
      className="relative flex-1 size-full grid min-w-0 min-h-0 bg-background"
      ref={dualRef}
      style={{ gridTemplateColumns: `minmax(0, ${splitPct}%) 5px minmax(0, 1fr)` }}
    >
      {renderPane("left", left, right, leftTitle)}
      <div
        className={`relative cursor-col-resize bg-background z-10 before:content-[''] before:absolute before:inset-y-0 before:transition-all ${
          resizing
            ? "before:left-px before:w-0.75 before:bg-primary"
            : "before:left-0.5 before:w-px before:bg-border hover:before:left-px hover:before:w-0.75 hover:before:bg-primary"
        }`}
        onMouseDown={startResize}
        onDoubleClick={() => setSplitPct(SFTP_SPLIT_DEFAULT)}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("sftp.resizePanes")}
      />
      {renderPane("right", right, left, rightTitle)}
      {notice && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-elevated border border-border text-foreground py-2 px-4 rounded-full text-xs shadow-[0_8px_24px_rgba(0,0,0,0.45)] z-80">
          {notice}
        </div>
      )}
      {confirmDelete && (
        <ConfirmModal
          title={
            confirmDelete.entries.length > 1
              ? t("sftp.deleteManyItems", { count: confirmDelete.entries.length })
              : confirmDelete.entries[0]?.isDir
                ? t("sftp.deleteFolder")
                : t("sftp.deleteFile")
          }
          message={
            confirmDelete.entries.length > 1
              ? t("sftp.confirmDeleteMany", { count: confirmDelete.entries.length })
              : confirmDelete.entries[0]?.isDir
                ? t("sftp.confirmDeleteFolder", { name: confirmDelete.entries[0].name })
                : t("sftp.confirmDeleteFile", { name: confirmDelete.entries[0]?.name ?? "" })
          }
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => void executeDelete()}
        />
      )}
      {renameTarget && (
        <Dialog open onClose={() => setRenameTarget(null)} className="max-w-105" ariaLabel={renameTarget.entry.isDir ? t("sftp.renameFolder") : t("sftp.renameFile")}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeRename();
            }}
          >
            <DialogHeader>
              <DialogTitle>{renameTarget.entry.isDir ? t("sftp.renameFolder") : t("sftp.renameFile")}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <div className="space-y-1.5">
                <Label htmlFor="sftp-rename-input">{t("sftp.newName")}</Label>
                <Input
                  id="sftp-rename-input"
                  autoFocus
                  value={renameTarget.value}
                  onChange={(e) => setRenameTarget((cur) => (cur ? { ...cur, value: e.target.value } : null))}
                />
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setRenameTarget(null)}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={!renameTarget.value.trim()}>{t("common.rename")}</Button>
            </DialogFooter>
          </form>
        </Dialog>
      )}
      {mkdirTarget && (
        <Dialog open onClose={() => setMkdirTarget(null)} className="max-w-105" ariaLabel={t("sftp.newFolder")}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeMkdir();
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("sftp.newFolder")}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <div className="space-y-1.5">
                <Label htmlFor="sftp-mkdir-input">{t("sftp.folderName")}</Label>
                <Input
                  id="sftp-mkdir-input"
                  autoFocus
                  placeholder="new-folder"
                  value={mkdirTarget.value}
                  onChange={(e) => setMkdirTarget((cur) => (cur ? { ...cur, value: e.target.value } : null))}
                />
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setMkdirTarget(null)}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={!mkdirTarget.value.trim()}>{t("common.create")}</Button>
            </DialogFooter>
          </form>
        </Dialog>
      )}
      {ctxMenu && (() => {
        const side = ctxMenu.side;
        const pane = side === "left" ? left : right;
        const other = side === "left" ? right : left;
        const canCopy = pane.target.kind !== "none" && other.target.kind !== "none" && Boolean(other.path);
        const otherName = other.target.kind === "local" ? t("common.local") : other.target.kind === "remote" ? other.target.hostName : t("sftp.otherPane");
        const items: ContextMenuItem[] = [];
        if (ctxMenu.entry) {
          const entry = ctxMenu.entry;
          const selectedSet = new Set(pane.selected);
          const targets = selectedSet.has(entry.path)
            ? pane.entries.filter((e) => selectedSet.has(e.path))
            : [entry];
          const isMulti = targets.length > 1;
          items.push(
            {
              label: isMulti
                ? t("sftp.copyManyTo", { count: targets.length, target: otherName })
                : t("sftp.copyTo", { target: otherName }),
              icon: "copy",
              disabled: !canCopy,
              onClick: () => void handleTransferMany(side, targets),
            },
          );
          if (!isMulti) {
            items.push({
              label: t("common.rename"),
              icon: "edit",
              onClick: () => setRenameTarget({ side, entry, value: entry.name }),
            });
          }
          items.push({
            label: isMulti ? t("sftp.deleteManyItems", { count: targets.length }) : t("common.delete"),
            icon: "trash",
            danger: true,
            separatorBefore: true,
            onClick: () => handleDeleteMany(side, targets),
          });
        }
        items.push(
          {
            label: t("common.refresh"),
            icon: "refresh",
            separatorBefore: items.length > 0,
            onClick: () => void loadDir(side, pane.target, pane.path, false, { preserveView: true }),
          },
          {
            label: t("sftp.newFolder"),
            icon: "plus",
            onClick: () => handleMkdir(side),
          },
        );
        return (
          <ContextMenu
            x={ctxMenu.x}
            y={ctxMenu.y}
            items={items}
            onClose={() => setCtxMenu(null)}
          />
        );
      })()}
    </div>
  );
}
