import { useCallback, useEffect, useState } from "react";
import { logout as authLogout, restoreSession } from "./auth";
import { insertWorkspace, listSnippets, listWorkspaces, renameWorkspace } from "./db";
import HostsView from "./components/HostsView";
import KeychainView from "./components/KeychainView";
import SftpView from "./components/SftpView";
import Login from "./components/Login";
import { HelpPage, InvoicesPage, WorkspacePage } from "./components/Pages";
import SettingsView from "./components/SettingsView";
import Sidebar from "./components/Sidebar";
import TopBar from "./components/TopBar";
import UpgradeModal from "./components/UpgradeModal";
import { isMac } from "./components/WindowControls";
import { isProActive } from "./sync";
import { DEFAULT_THEME_ID, THEME_STORAGE_KEY } from "./themes";
import { DEFAULT_SNIPPETS, Nav, Session, Snippet, Workspace, uid } from "./types";

const ACTIVE_WS_KEY = "koda-term.active-workspace";
const PLAN_PROMPT_SEEN_KEY = "koda-term.plan-prompt-seen";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = restoring
  const [nav, setNav] = useState<Nav>("hosts");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWs, setActiveWs] = useState<string>(() => localStorage.getItem(ACTIVE_WS_KEY) ?? "default");
  const [snippets, setSnippets] = useState<Snippet[]>(DEFAULT_SNIPPETS);
  const [palette, setPalette] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [invoiceRefreshKey, setInvoiceRefreshKey] = useState(0);
  const [themeId, setThemeId] = useState<string>(() => localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID);

  const refreshWorkspaces = useCallback(async () => {
    const ws = await listWorkspaces();
    setWorkspaces(ws);
    setActiveWs((cur) => (ws.some((w) => w.id === cur) ? cur : ws[0]?.id ?? "default"));
    return ws;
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

  useEffect(() => {
    restoreSession().then(setSession);
  }, []);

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
    setSession(s);
    // First sign-in: name the untouched default workspace after the user.
    const first = s.user.name.split(" ")[0];
    const ws = await listWorkspaces();
    const def = ws.find((w) => w.id === "default");
    if (def && def.name === "Personal" && first) {
      await renameWorkspace("default", `${first}'s Workspace`).catch(console.error);
      await refreshWorkspaces();
    }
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

  if (session === undefined) return <div className="shell" />;

  if (!session) {
    return <Login onSuccess={startSession} />;
  }

  const active = workspaces.find((w) => w.id === activeWs);

  return (
    <div className="shell">
      <TopBar
        session={session}
        onSearch={() => { setNav("hosts"); setPalette(true); }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setNav("help")}
        onOpenUpgrade={() => setUpgradeOpen(true)}
        onLogout={logout}
      />
      <div className="body">
        <Sidebar
          nav={nav}
          onNav={setNav}
          workspaces={workspaces}
          activeId={activeWs}
          onSelectWorkspace={(id) => { setActiveWs(id); setNav("hosts"); }}
          onCreateWorkspace={createWorkspace}
        />
        <main className="content">
          {/* Kept mounted so open terminals survive switching menus */}
          <div className="view" style={{ display: nav === "hosts" ? "flex" : "none" }}>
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
          <div className="view" style={{ display: nav === "sftp" ? "flex" : "none" }}>
            <SftpView key={activeWs} workspaceId={activeWs} isActive={nav === "sftp"} />
          </div>
          {nav === "workspace" && (
            <WorkspacePage
              key={activeWs}
              workspace={active}
              workspaceCount={workspaces.length}
              session={session}
              onRename={async (n) => { await renameWorkspace(activeWs, n).catch(console.error); await refreshWorkspaces(); }}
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
            />
          )}
          {nav === "help" && <HelpPage />}
        </main>
      </div>
      {settingsOpen && (
        <SettingsView
          themeId={themeId}
          onSelectTheme={setThemeId}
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
    </div>
  );
}
