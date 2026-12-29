import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../../core/ui";
import TerminalPane from "../TerminalPane";
import {
  deleteFolder,
  deleteHost,
  getOpenTabs,
  insertFolder,
  insertHost,
  listFolders,
  listHosts,
  listKeychainItems,
  saveOpenTabs,
  updateFolder,
  updateHost,
} from "../db";
import { Folder, Host, KeychainItem, Snippet, Status, Tab, uid } from "../types";
import { useI18n } from "../i18n";
import { ContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";
import { ConfirmModal, FolderModal, HostModal, Palette } from "./Modals";

interface Props {
  workspaceId: string;
  snippets: Snippet[];
  themeId: string;
  isPro: boolean;
  isActive: boolean;
  paletteOpen: boolean;
  onPaletteClose: () => void;
}

type Confirm = { kind: "host"; host: Host } | { kind: "folder"; folder: Folder } | null;

function parseQuickConnect(raw: string): { host: string; user: string; port: number } | null {
  const s = raw.trim().replace(/^ssh\s+/i, "");
  if (!s) return null;
  let port = 22;
  const portMatch = s.match(/(?:^|\s)-p\s+(\d+)/);
  if (portMatch) port = Number(portMatch[1]) || 22;
  const cleaned = s.replace(/(?:^|\s)-p\s+\d+/g, "").trim();
  if (!cleaned) return null;
  const token = cleaned.split(/\s+/)[0];
  let user = "root";
  let host = token;
  if (token.includes("@")) {
    const [u, h] = token.split("@");
    user = u || "root";
    host = h;
  }
  if (host.includes(":") && !host.startsWith("[")) {
    const [h, p] = host.split(":");
    host = h;
    if (!portMatch && Number(p)) port = Number(p);
  }
  if (!host) return null;
  return { host, user, port };
}

export default function HostsView({ workspaceId, snippets, themeId, isPro, isActive, paletteOpen, onPaletteClose }: Props) {
  const { t } = useI18n();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [keychainItems, setKeychainItems] = useState<KeychainItem[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [quickHost, setQuickHost] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null); // null = Hosts explorer view
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [sftp, setSftp] = useState(false);
  const [hostModal, setHostModal] = useState<{ host?: Host; folderId: string | null } | null>(null);
  const [folderModal, setFolderModal] = useState<{ folder?: Folder; parentId: string | null } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: { kind: "host"; host: Host } | { kind: "folder"; folder: Folder } } | null>(null);
  const senders = useRef<Record<string, (d: string) => void>>({});
  const tabsLoaded = useRef(false);

  const reload = useCallback(async () => {
    const [f, h, k] = await Promise.all([
      listFolders(workspaceId),
      listHosts(workspaceId),
      listKeychainItems(workspaceId),
    ]);
    setFolders(f);
    setHosts(h);
    setKeychainItems(k);
  }, [workspaceId]);

  useEffect(() => {
    setCurrentFolderId(null);
    setSearch("");
    reload().catch(console.error);
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    tabsLoaded.current = false;
    getOpenTabs(workspaceId)
      .then((st) => {
        if (cancelled) return;
        const raw = JSON.parse(st.tabsJson || "[]") as Array<{
          id: string;
          title: string;
          host: Host | null;
        }>;
        if (Array.isArray(raw) && raw.length > 0) {
          const restored: Tab[] = raw.map((item) => {
            const paneId = uid();
            return {
              id: item.id || uid(),
              title: item.title || item.host?.name || "Local",
              dir: "row",
              panes: [{ id: paneId, host: item.host ?? null }],
              focused: paneId,
            };
          });
          setTabs(restored);
          if (st.activeTabId && restored.some((t) => t.id === st.activeTabId)) {
            setActiveTab(st.activeTabId);
          } else {
            setActiveTab(null);
          }
        }
      })
      .catch(console.error)
      .finally(() => {
        if (!cancelled) tabsLoaded.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!tabsLoaded.current) return;
    const payload = tabs.map((t) => ({
      id: t.id,
      title: t.title,
      host: t.panes[0]?.host ?? null,
    }));
    saveOpenTabs(workspaceId, JSON.stringify(payload), activeTab ?? "").catch(console.error);
  }, [workspaceId, tabs, activeTab]);

  useEffect(() => {
    if (!isActive && !hostModal) return;
    listKeychainItems(workspaceId).then(setKeychainItems).catch(console.error);
  }, [isActive, hostModal, workspaceId]);

  const onStatus = useCallback(
    (id: string, s: Status) => setStatus((p) => (p[id] === s ? p : { ...p, [id]: s })),
    [],
  );
  const register = useCallback((id: string, fn: ((d: string) => void) | null) => {
    if (fn) senders.current[id] = fn;
    else delete senders.current[id];
  }, []);

  const keychainMap = useMemo(() => new Map(keychainItems.map((k) => [k.id, k])), [keychainItems]);
  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  // Count hosts recursively inside a folder
  const countHostsInFolder = useCallback(
    (folderId: string): number => {
      const direct = hosts.filter((h) => h.folderId === folderId).length;
      const children = folders.filter((f) => f.parentId === folderId);
      return direct + children.reduce((acc, c) => acc + countHostsInFolder(c.id), 0);
    },
    [folders, hosts],
  );

  // Build breadcrumb path for currentFolderId
  const breadcrumbs = useMemo(() => {
    const trail: Folder[] = [];
    let cur = currentFolderId ? folderMap.get(currentFolderId) : undefined;
    const guard = new Set<string>();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      trail.unshift(cur);
      cur = cur.parentId ? folderMap.get(cur.parentId) : undefined;
    }
    return trail;
  }, [currentFolderId, folderMap]);

  const query = search.trim().toLowerCase();
  const isSearching = query.length > 0;

  // Normal mode: show groups and hosts ONLY at currentFolderId (hosts inside a group don't appear at root)
  const visibleGroups = useMemo(() => {
    if (isSearching) return [];
    return folders.filter((f) => (f.parentId ?? null) === currentFolderId);
  }, [folders, currentFolderId, isSearching]);

  // Search mode: show ALL matching SSH hosts flat across all groups, with NO groups shown
  const visibleHosts = useMemo(() => {
    if (isSearching) {
      return hosts.filter((h) => {
        const kc = h.keychainId ? keychainMap.get(h.keychainId) : undefined;
        const user = kc?.username ? kc.username : h.user;
        const hay = `${h.name} ${user}@${h.host}:${h.port} ${h.host} ${user}`.toLowerCase();
        return hay.includes(query);
      });
    }
    return hosts.filter((h) => (h.folderId ?? null) === currentFolderId);
  }, [hosts, currentFolderId, isSearching, query, keychainMap]);

  const hostStatus = (hostId: string): Status => {
    const ss = tabs.flatMap((t) => t.panes.filter((p) => p.host?.id === hostId).map((p) => status[p.id]));
    if (ss.includes("connected")) return "connected";
    if (ss.includes("connecting")) return "connecting";
    if (ss.includes("error")) return "error";
    return "idle";
  };

  // ---- tabs / panes ----
  const openTab = (host: Host | null) => {
    let resolvedHost = host;
    if (host?.keychainId) {
      const kc = keychainMap.get(host.keychainId);
      if (kc?.username) {
        resolvedHost = { ...host, user: kc.username };
      }
    }
    const pane = { id: uid(), host: resolvedHost };
    const tab: Tab = { id: uid(), title: host?.name ?? "Local", dir: "row", panes: [pane], focused: pane.id };
    setTabs((t) => [...t, tab]);
    setActiveTab(tab.id);
  };

  const closeTab = (id: string) => {
    const rest = tabs.filter((x) => x.id !== id);
    setTabs(rest);
    if (activeTab === id) setActiveTab(rest.length ? rest[rest.length - 1].id : null);
  };

  const focusPane = (tabId: string, paneId: string) =>
    setTabs((ts) => ts.map((t) => (t.id === tabId && t.focused !== paneId ? { ...t, focused: paneId } : t)));

  const runSnippet = (cmd: string) => {
    const tab = tabs.find((t) => t.id === activeTab);
    if (tab) senders.current[tab.focused]?.(cmd + "\n");
    onPaletteClose();
  };

  const handleQuickConnect = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parsed = parseQuickConnect(search);
    if (!parsed) return;
    openTab({
      id: `quick-${uid()}`,
      workspaceId,
      folderId: null,
      name: `${parsed.user}@${parsed.host}`,
      host: parsed.host,
      user: parsed.user,
      port: parsed.port,
    });
  };

  const handleEmptyCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const val = quickHost.trim();
    if (!val) {
      setHostModal({ folderId: currentFolderId });
      return;
    }
    setHostModal({
      folderId: currentFolderId,
      host: {
        id: uid(),
        workspaceId,
        folderId: currentFolderId,
        name: val,
        host: val,
        user: "root",
        port: 22,
      },
    });
    setQuickHost("");
  };

  // ---- CRUD ----
  const saveHost = async (h: Host) => {
    try {
      const isExisting = hostModal?.host && hosts.some((x) => x.id === hostModal.host!.id);
      if (isExisting) await updateHost(h);
      else await insertHost(h);
      await reload();
    } catch (e) {
      console.error(e);
    }
    setHostModal(null);
  };

  const saveFolder = async (f: Folder) => {
    try {
      const isExisting = folderModal?.folder && folders.some((x) => x.id === folderModal.folder!.id);
      if (isExisting) await updateFolder(f);
      else await insertFolder(f);
      await reload();
    } catch (e) {
      console.error(e);
    }
    setFolderModal(null);
  };

  const doDelete = async () => {
    if (!confirm) return;
    try {
      if (confirm.kind === "host") await deleteHost(confirm.host.id);
      else {
        await deleteFolder(confirm.folder.id);
        if (currentFolderId === confirm.folder.id) setCurrentFolderId(null);
      }
      await reload();
    } catch (e) {
      console.error(e);
    }
    setConfirm(null);
  };

  const current = tabs.find((t) => t.id === activeTab);
  const showingExplorer = activeTab === null;
  const isCompletelyEmpty = folders.length === 0 && hosts.length === 0;
  const isFolderEmpty = !isSearching && visibleGroups.length === 0 && visibleHosts.length === 0;

  return (
    <div className="flex-1 size-full flex flex-col min-w-0 min-h-0">
      {/* Top tab bar appears when at least one terminal tab is open */}
      {tabs.length > 0 && (
        <div className="flex items-stretch shrink-0 bg-surface border-b border-border h-9.5 w-full min-w-0">
          <div className="flex flex-1 overflow-x-auto">
            <div
              className={`flex items-center gap-2 pl-3.5 pr-3 border-r border-border border-t-2 cursor-pointer whitespace-nowrap ${
                showingExplorer ? "border-t-primary text-foreground bg-background" : "border-t-transparent text-muted-foreground"
              }`}
              onClick={() => setActiveTab(null)}
            >
              <Icon name="server" size={14} />
              <span>{t("nav.hosts")}</span>
            </div>
            {tabs.map((t) => {
              const st = status[t.focused] ?? "idle";
              const dotCls =
                st === "connected"
                  ? "size-2 rounded-full shrink-0 inline-block bg-success"
                  : st === "connecting"
                    ? "size-2.5 rounded-full shrink-0 inline-block bg-transparent border-2 border-warning/30 border-t-warning animate-koda-spin"
                    : st === "error"
                      ? "size-2 rounded-full shrink-0 inline-block bg-destructive"
                      : "size-2 rounded-full shrink-0 inline-block bg-muted-foreground";
              return (
                <div
                  key={t.id}
                  className={`flex items-center gap-2 pl-3.5 pr-3 border-r border-border border-t-2 cursor-pointer whitespace-nowrap ${
                    t.id === activeTab ? "border-t-primary text-foreground bg-background" : "border-t-transparent text-muted-foreground"
                  }`}
                  onClick={() => setActiveTab(t.id)}
                >
                  <span className={dotCls} />
                  <span>{t.title}</span>
                  <button
                    className="bg-transparent border-0 text-muted-foreground p-0.5 flex rounded hover:text-destructive cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id);
                    }}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              );
            })}
          </div>
          {current && (
            <div className="flex items-center gap-1.5 px-2.5">
              <Button
                size="sm"
                variant={sftp ? "default" : "secondary"}
                onClick={() => setSftp((s) => !s)}
              >
                <Icon name="sftp" size={14} /> SFTP
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Hosts Explorer (no extra sidebar) */}
      <div className={`flex-1 flex-col min-w-0 min-h-0 px-5 pt-3.5 pb-5 gap-3 ${showingExplorer ? "flex" : "hidden"}`}>
        <form
          className="flex items-center gap-2.5 bg-surface border border-border rounded-[10px] py-1.5 pl-3 pr-2 text-muted-foreground focus-within:border-primary focus-within:shadow-[0_0_0_1px_color-mix(in_srgb,var(--koda-accent)_40%,transparent)]"
          onSubmit={handleQuickConnect}
        >
          <Icon name="search" size={15} />
          <input
            className="border-0 bg-transparent py-1 px-0.5 shadow-none flex-1 min-w-0 focus:border-0 focus:shadow-none"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("hosts.searchPlaceholder")}
          />
          {search && (
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() => setSearch("")}
              title={t("common.clearSearch")}
            >
              <Icon name="x" size={14} />
            </Button>
          )}
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            disabled={!parseQuickConnect(search)}
          >
            {t("hosts.connect")}
          </Button>
        </form>

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setHostModal({ folderId: currentFolderId })}>
              <Icon name="plus" size={14} /> {t("hosts.newHost")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setFolderModal({ parentId: currentFolderId })}>
              <Icon name="folder" size={14} /> {t("hosts.newGroup")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => openTab(null)}>
              <Icon name="terminal" size={14} /> {t("hosts.terminal")}
            </Button>
          </div>

          {!isSearching && breadcrumbs.length > 0 && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <button
                type="button"
                className="bg-transparent border-0 py-0.5 px-1.5 rounded-md text-muted-foreground hover:bg-surface hover:text-foreground"
                onClick={() => setCurrentFolderId(null)}
              >
                {t("nav.hosts")}
              </button>
              {breadcrumbs.map((b, idx) => (
                <span key={b.id} className="inline-flex items-center gap-1">
                  <Icon name="chevronRight" size={12} />
                  <button
                    type="button"
                    className={`bg-transparent border-0 py-0.5 px-1.5 rounded-md hover:bg-surface hover:text-foreground ${
                      idx === breadcrumbs.length - 1 ? "text-foreground font-semibold" : "text-muted-foreground"
                    }`}
                    onClick={() => setCurrentFolderId(b.id)}
                  >
                    {b.name}
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-5 pt-1">
          {isCompletelyEmpty && !isSearching ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-center py-8 px-4">
              <div className="size-13.5 rounded-[14px] bg-surface border border-border inline-flex items-center justify-center text-primary mb-1">
                <Icon name="server" size={26} />
              </div>
              <h2 className="text-lg font-semibold m-0">{t("hosts.createHost")}</h2>
              <p className="text-muted-foreground mt-0 mb-2 max-w-85">{t("hosts.createHostDesc")}</p>
              <form className="w-full max-w-80 flex flex-col gap-2.5" onSubmit={handleEmptyCreate}>
                <input
                  value={quickHost}
                  onChange={(e) => setQuickHost(e.target.value)}
                  placeholder={t("hosts.quickHostPlaceholder")}
                />
                <div className="flex items-center justify-center gap-2">
                  <Button type="submit">
                    <Icon name="plus" size={14} /> {t("hosts.newHost")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => setFolderModal({ parentId: currentFolderId })}
                  >
                    <Icon name="folder" size={14} /> {t("hosts.newGroup")}
                  </Button>
                </div>
              </form>
            </div>
          ) : isSearching ? (
            <section className="flex flex-col gap-2.5">
              <div className="text-xs font-semibold text-muted-foreground tracking-[0.02em]">
                {t("hosts.searchResults", { count: visibleHosts.length })}
              </div>
              {visibleHosts.length === 0 ? (
                <div className="text-muted-foreground">{t("hosts.noMatches", { query: search.trim() })}</div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                  {visibleHosts.map((h) => {
                    const kc = h.keychainId ? keychainMap.get(h.keychainId) : undefined;
                    const displayUser = kc?.username ? kc.username : h.user;
                    const st = hostStatus(h.id);
                    return (
                      <div
                        key={h.id}
                        className="group flex items-center gap-3 py-3 px-3.5 rounded-[10px] bg-elevated border border-border cursor-pointer min-w-0 transition-colors hover:border-primary hover:bg-hover"
                        onClick={() => openTab(h)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: "host", host: h } });
                        }}
                      >
                        <div className="size-9.5 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-primary/16 text-primary border border-primary/32">
                          <Icon name="server" size={18} />
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                          <div className="font-semibold text-ui text-foreground flex items-center gap-1.5 min-w-0">
                            {st !== "idle" && <span className={`dot ${st}`} />}
                            <span className="truncate">{h.name}</span>
                            {kc && (
                              <span className="inline-flex items-center text-primary opacity-85 shrink-0" title={`Keychain: ${kc.name}`}>
                                <Icon name={kc.kind === "private_key" ? "key" : "lock"} size={11} />
                              </span>
                            )}
                          </div>
                          <div className="text-label text-muted-foreground font-mono truncate">
                            {displayUser}@{h.host}:{h.port}
                          </div>
                        </div>
                        <div className="hidden group-hover:flex gap-0.5 shrink-0">
                          <button
                            className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                            title={t("common.edit")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setHostModal({ host: h, folderId: h.folderId });
                            }}
                          >
                            <Icon name="edit" size={13} />
                          </button>
                          <button
                            className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                            title={t("common.delete")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirm({ kind: "host", host: h });
                            }}
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : isFolderEmpty ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-center py-8 px-4">
              <div className="size-13.5 rounded-[14px] bg-surface border border-border inline-flex items-center justify-center text-primary mb-1">
                <Icon name="folder" size={24} />
              </div>
              <h2 className="text-lg font-semibold m-0">{t("hosts.emptyGroup")}</h2>
              <p className="text-muted-foreground mt-0 mb-2 max-w-85">{t("hosts.emptyGroupDesc")}</p>
              <div className="flex items-center justify-center gap-2">
                <Button onClick={() => setHostModal({ folderId: currentFolderId })}>
                  <Icon name="plus" size={14} /> {t("hosts.newHost")}
                </Button>
                <Button variant="secondary" onClick={() => setFolderModal({ parentId: currentFolderId })}>
                  <Icon name="folder" size={14} /> {t("hosts.newGroup")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {visibleGroups.length > 0 && (
                <section className="flex flex-col gap-2.5">
                  <div className="text-xs font-semibold text-muted-foreground tracking-[0.02em]">{t("hosts.groups")}</div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                    {visibleGroups.map((g) => {
                      const count = countHostsInFolder(g.id);
                      return (
                        <div
                          key={g.id}
                          className="group flex items-center gap-3 py-3 px-3.5 rounded-[10px] bg-elevated border border-border cursor-pointer min-w-0 transition-colors hover:border-primary hover:bg-hover"
                          onClick={() => setCurrentFolderId(g.id)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: "folder", folder: g } });
                          }}
                        >
                          <div className="size-9.5 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-white/6 text-foreground border border-border">
                            <Icon name="folder" size={18} />
                          </div>
                          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                            <div className="font-semibold text-ui text-foreground truncate">{g.name}</div>
                            <div className="text-label text-muted-foreground">
                              {count} {count === 1 ? t("hosts.hostSingular") : t("hosts.hostPlural")}
                            </div>
                          </div>
                          <div className="hidden group-hover:flex gap-0.5 shrink-0">
                            <button
                              className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                              title={t("hosts.newSubGroup")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setFolderModal({ parentId: g.id });
                              }}
                            >
                              <Icon name="folder" size={13} />
                            </button>
                            <button
                              className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                              title={t("hosts.newHostHere")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setHostModal({ folderId: g.id });
                              }}
                            >
                              <Icon name="plus" size={13} />
                            </button>
                            <button
                              className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                              title={t("hosts.deleteGroup")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirm({ kind: "folder", folder: g });
                              }}
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {visibleHosts.length > 0 && (
                <section className="flex flex-col gap-2.5">
                  <div className="text-xs font-semibold text-muted-foreground tracking-[0.02em]">{t("hosts.hosts")}</div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                    {visibleHosts.map((h) => {
                      const kc = h.keychainId ? keychainMap.get(h.keychainId) : undefined;
                      const displayUser = kc?.username ? kc.username : h.user;
                      const st = hostStatus(h.id);
                      return (
                        <div
                          key={h.id}
                          className="group flex items-center gap-3 py-3 px-3.5 rounded-[10px] bg-elevated border border-border cursor-pointer min-w-0 transition-colors hover:border-primary hover:bg-hover"
                          onClick={() => openTab(h)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setCtxMenu({ x: e.clientX, y: e.clientY, target: { kind: "host", host: h } });
                          }}
                        >
                          <div className="size-9.5 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-primary/16 text-primary border border-primary/32">
                            <Icon name="server" size={18} />
                          </div>
                          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                            <div className="font-semibold text-ui text-foreground flex items-center gap-1.5 min-w-0">
                              {st !== "idle" && <span className={`dot ${st}`} />}
                              <span className="truncate">{h.name}</span>
                              {kc && (
                                <span className="inline-flex items-center text-primary opacity-85 shrink-0" title={`Keychain: ${kc.name}`}>
                                  <Icon name={kc.kind === "private_key" ? "key" : "lock"} size={11} />
                                </span>
                              )}
                            </div>
                            <div className="text-label text-muted-foreground font-mono truncate">
                              {displayUser}@{h.host}:{h.port}
                            </div>
                          </div>
                          <div className="hidden group-hover:flex gap-0.5 shrink-0">
                            <button
                              className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                              title={t("common.edit")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setHostModal({ host: h, folderId: h.folderId });
                              }}
                            >
                              <Icon name="edit" size={13} />
                            </button>
                            <button
                              className="bg-transparent border-0 p-1.25 rounded-md text-muted-foreground flex hover:bg-border hover:text-primary"
                              title={t("common.delete")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirm({ kind: "host", host: h });
                              }}
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mounted terminal tabs (kept alive when switching back to Hosts explorer) */}
      <div className={`flex-1 min-h-0 ${showingExplorer ? "hidden" : "flex"}`}>
        <div className="flex-1 relative min-w-0">
          {tabs.map((tTab) => (
            <div key={tTab.id} className={`absolute inset-0 ${tTab.id === activeTab ? "flex" : "hidden"}`}>
              <div className={`flex-1 flex min-w-0 min-h-0 ${tTab.dir === "column" ? "flex-col" : "flex-row"}`}>
                {tTab.panes.map((p) => {
                  const paneStatus = status[p.id] ?? "idle";
                  return (
                    <div
                      key={p.id}
                      className={`flex-1 min-w-0 min-h-0 relative border ${
                        tTab.focused === p.id && tTab.panes.length > 1 ? "border-primary/55" : "border-border"
                      }`}
                    >
                      <TerminalPane
                        paneId={p.id}
                        host={p.host}
                        themeId={themeId}
                        isPro={isPro}
                        snippets={snippets}
                        visible={tTab.id === activeTab}
                        focused={tTab.focused === p.id}
                        onStatus={onStatus}
                        onFocus={() => focusPane(tTab.id, p.id)}
                        register={register}
                      />
                      {paneStatus === "connecting" && (
                        <div
                          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-background/88 backdrop-blur-[2px] pointer-events-none text-center p-6"
                          role="status"
                          aria-live="polite"
                        >
                          <div className="size-7.5 rounded-full border-[3px] border-warning/25 border-t-warning animate-koda-spin" />
                          <div className="text-ui font-semibold text-foreground">
                            {p.host ? t("hosts.connectingTo", { name: p.host.name }) : t("hosts.startingTerminal")}
                          </div>
                          {p.host && (
                            <div className="text-xs text-muted-foreground font-mono">
                              {p.host.user}@{p.host.host}:{p.host.port}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {sftp && (
          <aside className="w-70 bg-surface border-l border-border p-3.5 text-muted-foreground">
            <h3 className="m-0 mb-2 text-foreground text-sm font-semibold">SFTP</h3>
            <div>{t("hosts.sftpComingSoon")}</div>
            <div className="mt-3 border border-dashed border-border rounded-lg py-7 px-3 text-center">{t("hosts.dropFiles")}</div>
          </aside>
        )}
      </div>

      {hostModal && (
        <HostModal
          workspaceId={workspaceId}
          folders={folders}
          keychainItems={keychainItems}
          initial={hostModal.host}
          defaultFolderId={hostModal.folderId}
          onClose={() => setHostModal(null)}
          onSave={saveHost}
        />
      )}
      {folderModal && (
        <FolderModal
          workspaceId={workspaceId}
          folders={folders}
          initial={folderModal.folder}
          defaultParentId={folderModal.parentId}
          onClose={() => setFolderModal(null)}
          onSave={saveFolder}
        />
      )}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={
            ctxMenu.target.kind === "host"
              ? [
                  {
                    label: t("common.edit"),
                    icon: "edit",
                    onClick: () => {
                      const h = (ctxMenu.target as { kind: "host"; host: Host }).host;
                      setHostModal({ host: h, folderId: h.folderId });
                    },
                  },
                  {
                    label: t("common.delete"),
                    icon: "trash",
                    danger: true,
                    separatorBefore: true,
                    onClick: () => {
                      const h = (ctxMenu.target as { kind: "host"; host: Host }).host;
                      setConfirm({ kind: "host", host: h });
                    },
                  },
                ]
              : [
                  {
                    label: t("common.edit"),
                    icon: "edit",
                    onClick: () => {
                      const g = (ctxMenu.target as { kind: "folder"; folder: Folder }).folder;
                      setFolderModal({ folder: g, parentId: g.parentId });
                    },
                  },
                  {
                    label: t("common.delete"),
                    icon: "trash",
                    danger: true,
                    separatorBefore: true,
                    onClick: () => {
                      const g = (ctxMenu.target as { kind: "folder"; folder: Folder }).folder;
                      setConfirm({ kind: "folder", folder: g });
                    },
                  },
                ]
          }
        />
      )}
      {confirm && (
        <ConfirmModal
          title={confirm.kind === "folder" ? t("hosts.deleteGroup") : t("hosts.deleteHost")}
          message={
            confirm.kind === "host"
              ? t("hosts.confirmDeleteHost", { name: confirm.host.name })
              : t("hosts.confirmDeleteGroup", { name: confirm.folder.name })
          }
          onClose={() => setConfirm(null)}
          onConfirm={doDelete}
        />
      )}
      {paletteOpen && <Palette snippets={snippets} onClose={onPaletteClose} onRun={runSnippet} />}
    </div>
  );
}
