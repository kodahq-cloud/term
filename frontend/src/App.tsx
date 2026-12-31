import { useCallback, useEffect, useRef, useState } from "react";
import { logout as authLogout, restoreSession } from "./auth";
import { insertWorkspace, listSnippets, listWorkspaces, renameWorkspace, subscribeLocalMutation } from "./db";
import HostsView from "./components/HostsView";
import KeychainView from "./components/KeychainView";
import KnownHostsView from "./components/KnownHostsView";
import PortForwardingView from "./components/PortForwardingView";
import SftpView from "./components/SftpView";
import SnippetsView from "./components/SnippetsView";
import Login from "./components/Login";
import { HelpPage, InvoicesPage, WorkspacePage } from "./components/Pages";
import SettingsView from "./components/SettingsView";
import BottomNav from "./components/BottomNav";
import Sidebar from "./components/Sidebar";
import TopBar from "./components/TopBar";
import UpgradeModal from "./components/UpgradeModal";
import { UpdateModal } from "./components/UpdateModal";
import { isMac, isMobile } from "./components/WindowControls";
import { Events } from "@wailsio/runtime";
import { FORCE_LOGOUT_EVENT } from "./lib/wails";
import { LANGUAGE_STORAGE_KEY, normalizeLanguage, useI18n } from "./i18n";
import { isProActive, pullWorkspace, pushWorkspace, syncWorkspaces } from "./sync";
import { DEFAULT_THEME_ID, THEME_STORAGE_KEY } from "./themes";
import { DEFAULT_SNIPPETS, Nav, Session, Snippet, Workspace, uid } from "./types";
import {
  checkForUpdate,
  getCheckUpdatesOnStartup,
  getCheckUpdatesPeriodically,
  UPDATE_PREFS_EVENT,
  type UpdateInfo,
} from "./update";

const ACTIVE_WS_KEY = "koda-term.active-workspace";
const PLAN_PROMPT_SEEN_KEY = "koda-term.plan-prompt-seen";
const AUTO_PUSH_DEBOUNCE_MS = 2000;
const AUTO_FOCUS_PULL_COOLDOWN_MS = 60_000;

export default function App() {
  const { setLanguage } = useI18n();
  const [authNoticeMsg, setAuthNoticeMsg] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = restoring
  const [nav, setNav] = useState<Nav>("hosts");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWs, setActiveWs] = useState<string>(() => localStorage.getItem(ACTIVE_WS_KEY) ?? "default");
  const [snippets, setSnippets] = useState<Snippet[]>(DEFAULT_SNIPPETS);
  const [palette, setPalette] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [checkUpdatesPeriodically, setCheckUpdatesPeriodicallyState] = useState<boolean>(() => getCheckUpdatesPeriodically());
  const [invoiceRefreshKey, setInvoiceRefreshKey] = useState(0);
  const [themeId, setThemeId] = useState<string>(() => localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID);

  const workspacesRef = useRef<Workspace[]>([]);
  const activeWsRef = useRef<string>(activeWs);
  const pushTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pushInFlightRef = useRef<Set<string>>(new Set());
  const pullInFlightRef = useRef(false);

  workspacesRef.current = workspaces;
  activeWsRef.current = activeWs;

  useEffect(() => {
    const onPrefsChanged = () => setCheckUpdatesPeriodicallyState(getCheckUpdatesPeriodically());
    const onForceLogout = () => {
      setSettingsOpen(false);
      setUpgradeOpen(false);
      setAuthNoticeMsg("Session has expired or is invalid. Please log in again.");
      setSession(null);
    };
    let offAuthExpired: (() => void) | undefined;
    try {
      offAuthExpired = Events.On("auth:expired", onForceLogout);
    } catch {
      // ignore outside wails runtime
    }
    window.addEventListener(UPDATE_PREFS_EVENT, onPrefsChanged);
    window.addEventListener(FORCE_LOGOUT_EVENT, onForceLogout);
    return () => {
      offAuthExpired?.();
      window.removeEventListener(UPDATE_PREFS_EVENT, onPrefsChanged);
      window.removeEventListener(FORCE_LOGOUT_EVENT, onForceLogout);
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!getCheckUpdatesOnStartup()) return;
      try {
        const info = await checkForUpdate();
        if (info?.hasUpdate) {
          setAvailableUpdate(info);
          setUpdateModalOpen(true);
        }
      } catch {
        // ignore offline/background errors
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!checkUpdatesPeriodically) return;
    const interval = setInterval(async () => {
      try {
        const info = await checkForUpdate();
        if (info?.hasUpdate) {
          setAvailableUpdate(info);
          setUpdateModalOpen(true);
        }
      } catch {
        // ignore offline/background errors
      }
    }, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, [checkUpdatesPeriodically]);

  const refreshWorkspaces = useCallback(async () => {
    const ws = await listWorkspaces();
    setWorkspaces(ws);
    setActiveWs((cur) => (ws.some((w) => w.id === cur) ? cur : ws[0]?.id ?? "default"));
    return ws;
  }, []);

  const refreshSnippets = useCallback(async () => {
    const s = await listSnippets();
    setSnippets(s);
  }, []);

  useEffect(() => {
    refreshWorkspaces().catch(console.error);
    listSnippets().then((s) => s.length && setSnippets(s)).catch(console.error);
  }, [refreshWorkspaces]);

  useEffect(() => localStorage.setItem(ACTIVE_WS_KEY, activeWs), [activeWs]);
  useEffect(() => localStorage.setItem(THEME_STORAGE_KEY, themeId), [themeId]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "p" && session) {
        e.preventDefault();
        setNav("hosts");
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [session]);

  const ensureDefaultWorkspaceForUser = useCallback(async (user?: Session["user"] | null) => {
    const first = user?.name?.trim().split(/\s+/)[0] || "My";
    const defaultName = `${first}'s Workspace`;

    // For Pro users, sync with the server first to confirm whether any
    // workspaces already exist remotely before creating a local default.
    if (user && isProActive(user)) {
      let synced: Workspace[];
      try {
        synced = await syncWorkspaces();
      } catch (err) {
        console.warn("syncWorkspaces failed before default workspace check:", err);
        await refreshWorkspaces();
        return;
      }
      if (synced.some((w) => w.isSynced)) {
        await refreshWorkspaces();
        return;
      }
      if (synced.length === 0) {
        await insertWorkspace({ id: "default", name: defaultName }).catch(console.error);
        await refreshWorkspaces();
        return;
      }
      const def = synced.find((w) => w.id === "default");
      if (def && def.name === "Personal") {
        await renameWorkspace("default", defaultName).catch(console.error);
        await refreshWorkspaces();
      }
      return;
    }

    // Local / Free users: create or rename the default workspace locally.
    const ws = await listWorkspaces();
    if (ws.length === 0) {
      const w = { id: "default", name: defaultName };
      await insertWorkspace(w).catch(console.error);
      await refreshWorkspaces();
      return;
    }
    const def = ws.find((w) => w.id === "default");
    if (def && def.name === "Personal") {
      await renameWorkspace("default", defaultName).catch(console.error);
      await refreshWorkspaces();
    }
  }, [refreshWorkspaces]);

  useEffect(() => {
    restoreSession().then((restored) => {
      setSession(restored);
      if (!localStorage.getItem(LANGUAGE_STORAGE_KEY)) {
        const userLang = normalizeLanguage(restored?.user?.language);
        if (userLang) setLanguage(userLang);
      }
      if (restored?.user) {
        ensureDefaultWorkspaceForUser(restored.user).catch(console.error);
      }
    });
  }, [setLanguage, ensureDefaultWorkspaceForUser]);

  // Auto-sync for active Pro sessions:
  // 1. Initial sync + pull on startup/login
  // 2. Debounced auto-push after local folder/host/keychain mutations
  // 3. Periodic + focus-based pull for the active synced workspace
  useEffect(() => {
    if (!session || !isProActive(session.user)) return;

    let cancelled = false;
    const isSyncedWorkspace = (id: string) =>
      workspacesRef.current.some((w) => w.id === id && !!w.isSynced);

    const runPull = async (includeAll: boolean) => {
      if (cancelled || pullInFlightRef.current) return;
      pullInFlightRef.current = true;
      try {
        const syncedList = await syncWorkspaces();
        if (cancelled) return;
        const targets = includeAll
          ? syncedList.filter((w) => w.isSynced)
          : syncedList.filter((w) => w.isSynced && w.id === activeWsRef.current);

        for (const ws of targets) {
          if (cancelled) return;
          // Skip pulling if this workspace has unsaved local edits pending or pushing.
          if (pushTimersRef.current.has(ws.id) || pushInFlightRef.current.has(ws.id)) continue;
          try {
            await pullWorkspace(ws.id);
          } catch (err) {
            console.warn("auto-pull failed:", err);
          }
        }
        if (!cancelled) {
          await refreshWorkspaces();
        }
      } catch (err) {
        console.warn("auto-sync failed:", err);
      } finally {
        pullInFlightRef.current = false;
      }
    };

    // Go autosync worker handles startup catch-up, live StreamEvents, and 5-min heartbeat.
    // Frontend handles debounced auto-push on local mutations and throttled focus pull.
    let lastFocusPullAt = Date.now();

    const unsubscribe = subscribeLocalMutation((workspaceId) => {
      const targetId = workspaceId || activeWsRef.current;
      if (!targetId || !isSyncedWorkspace(targetId)) return;

      const existing = pushTimersRef.current.get(targetId);
      if (existing) clearTimeout(existing);

      const timer = setTimeout(() => {
        pushTimersRef.current.delete(targetId);
        if (cancelled || pushInFlightRef.current.has(targetId) || !isSyncedWorkspace(targetId)) return;
        pushInFlightRef.current.add(targetId);
        pushWorkspace(targetId)
          .then(() => {
            if (!cancelled) void refreshWorkspaces();
          })
          .catch((err) => {
            console.warn("auto-push failed:", err);
          })
          .finally(() => {
            pushInFlightRef.current.delete(targetId);
          });
      }, AUTO_PUSH_DEBOUNCE_MS);

      pushTimersRef.current.set(targetId, timer);
    });

    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusPullAt < AUTO_FOCUS_PULL_COOLDOWN_MS) return;
      lastFocusPullAt = now;
      void runPull(false);
    };
    window.addEventListener("focus", onFocus);

    let offSyncEvent: (() => void) | undefined;
    try {
      offSyncEvent = Events.On("sync:updated", () => {
        if (!cancelled) void refreshWorkspaces();
      });
    } catch {
      // ignore outside wails runtime
    }

    const timers = pushTimersRef.current;
    return () => {
      cancelled = true;
      unsubscribe();
      offSyncEvent?.();
      window.removeEventListener("focus", onFocus);
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, [session, refreshWorkspaces]);

  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("input, textarea, [contenteditable='true']")) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onCtx);
    return () => window.removeEventListener("contextmenu", onCtx);
  }, []);

  const startSession = async (s: Session) => {
    setAuthNoticeMsg(null);
    setSession(s);
    if (!localStorage.getItem(LANGUAGE_STORAGE_KEY)) {
      const userLang = normalizeLanguage(s.user.language);
      if (userLang) setLanguage(userLang);
    }
    // First sign-in: ensure the default workspace is created/named after the user.
    await ensureDefaultWorkspaceForUser(s.user).catch(console.error);
    if (!isProActive(s.user) && !localStorage.getItem(PLAN_PROMPT_SEEN_KEY)) {
      setUpgradeOpen(true);
    }
  };

  const logout = () => {
    authLogout();
    setSession(null);
    setNav("hosts");
  };

  const createWorkspace = async (name: string) => {
    const w = { id: uid(), name };
    await insertWorkspace(w).catch(console.error);
    await refreshWorkspaces();
    setActiveWs(w.id);
    setNav("hosts");
  };

  if (session === undefined) return <div className="flex flex-col h-full" />;

  if (!session) {
    return <Login onSuccess={startSession} initialError={authNoticeMsg} />;
  }

  const active = workspaces.find((w) => w.id === activeWs);

  return (
    <div className="flex flex-col h-full">
      {!isMobile && (
        <TopBar
          session={session}
          onSearch={() => { setNav("hosts"); setPalette(true); }}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenHelp={() => setNav("help")}
          onOpenUpgrade={() => setUpgradeOpen(true)}
          onOpenUpdate={() => setUpdateModalOpen(true)}
          updateInfo={availableUpdate}
          isUpdateModalOpen={updateModalOpen}
          onLogout={logout}
        />
      )}
      <div className="flex-1 flex min-h-0">
        {!isMobile && (
          <Sidebar
            nav={nav}
            onNav={setNav}
            workspaces={workspaces}
            activeId={activeWs}
            onSelectWorkspace={(id) => { setActiveWs(id); setNav("hosts"); }}
            onCreateWorkspace={createWorkspace}
          />
        )}
        <main className={`flex-1 min-w-0 flex flex-col ${isMobile ? "pt-[env(safe-area-inset-top)]" : ""}`}>
          {/* Kept mounted so open terminals survive switching menus */}
          <div className={`flex-1 min-h-0 ${nav === "hosts" ? "flex" : "hidden"}`}>
            <HostsView
              key={activeWs}
              workspaceId={activeWs}
              snippets={snippets}
              themeId={themeId}
              isPro={isProActive(session.user)}
              isActive={nav === "hosts"}
              paletteOpen={palette}
              onPaletteClose={() => setPalette(false)}
            />
          </div>
          {nav === "keychain" && <KeychainView key={activeWs} workspaceId={activeWs} />}
          <div className={`flex-1 min-h-0 ${nav === "port-forwarding" ? "flex" : "hidden"}`}>
            <PortForwardingView key={activeWs} workspaceId={activeWs} isActive={nav === "port-forwarding"} />
          </div>
          {nav === "snippets" && <SnippetsView snippets={snippets} onReload={refreshSnippets} />}
          {nav === "known-hosts" && <KnownHostsView />}
          <div className={`flex-1 min-h-0 ${nav === "sftp" ? "flex" : "hidden"}`}>
            <SftpView key={activeWs} workspaceId={activeWs} isActive={nav === "sftp"} />
          </div>
          {nav === "workspace" && (
            <WorkspacePage
              key={activeWs}
              workspace={active}
              workspaceCount={workspaces.length}
              session={session}
              onRename={async (n) => {
                await renameWorkspace(activeWs, n).catch(console.error);
                if (active?.isSynced) {
                  const { updateCloudWorkspace } = await import("./sync");
                  await updateCloudWorkspace(activeWs, n).catch(console.error);
                }
                await refreshWorkspaces();
              }}
              onRefreshWorkspaces={refreshWorkspaces}
              onSelectWorkspace={(id) => setActiveWs(id)}
              onWorkspaceRemoved={async () => {
                const ws = await refreshWorkspaces();
                if (ws[0]?.id) setActiveWs(ws[0].id);
                setNav("hosts");
              }}
              onOpenUpgrade={() => setUpgradeOpen(true)}
            />
          )}
          {nav === "invoices" && (
            <InvoicesPage
              session={session}
              workspaceName={active?.name}
              refreshKey={invoiceRefreshKey}
              onOpenUpgrade={() => setUpgradeOpen(true)}
              onUserUpdated={(user) => setSession((prev) => (prev ? { ...prev, user } : prev))}
            />
          )}
          {nav === "help" && <HelpPage />}
        </main>
      </div>
      {isMobile && (
        <BottomNav
          nav={nav}
          onNav={setNav}
          session={session}
          workspaces={workspaces}
          activeId={activeWs}
          onSelectWorkspace={(id) => { setActiveWs(id); setNav("hosts"); }}
          onCreateWorkspace={createWorkspace}
          onSearch={() => { setNav("hosts"); setPalette(true); }}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenUpgrade={() => setUpgradeOpen(true)}
          onLogout={logout}
        />
      )}
      {settingsOpen && (
        <SettingsView
          user={session.user}
          themeId={themeId}
          workspaceId={activeWs}
          workspaces={workspaces}
          onSelectTheme={setThemeId}
          onUserUpdated={(updatedUser) => setSession({ user: updatedUser })}
          onUpgradeToPro={() => setUpgradeOpen(true)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {upgradeOpen && (
        <UpgradeModal
          isPro={isProActive(session.user)}
          workspaceId={active?.isSynced ? active.id : ""}
          onClose={() => {
            localStorage.setItem(PLAN_PROMPT_SEEN_KEY, "1");
            setUpgradeOpen(false);
          }}
          onInvoiceChanged={() => setInvoiceRefreshKey((k) => k + 1)}
          onUpgraded={async () => {
            const refreshed = await restoreSession();
            if (refreshed) setSession(refreshed);
            setInvoiceRefreshKey((k) => k + 1);
          }}
        />
      )}
      <UpdateModal
        isOpen={updateModalOpen}
        updateInfo={availableUpdate}
        onClose={() => setUpdateModalOpen(false)}
      />
    </div>
  );
}
