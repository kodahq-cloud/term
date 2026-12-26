import { callService } from "./lib/wails";
import type { Folder, GeneratedKeyPair, Host, KeychainItem, Snippet, SSHKeyType, Workspace } from "./types";

const STORE = "github.com/kodahq-cloud/term/internal/store.Service";

type LocalMutationListener = (workspaceId?: string) => void;
const mutationListeners = new Set<LocalMutationListener>();

export function subscribeLocalMutation(listener: LocalMutationListener): () => void {
  mutationListeners.add(listener);
  return () => {
    mutationListeners.delete(listener);
  };
}

function emitLocalMutation(workspaceId?: string) {
  mutationListeners.forEach((fn) => fn(workspaceId));
}

// ---- workspaces ----
export async function listWorkspaces(): Promise<Workspace[]> {
  return (await callService<Workspace[]>(`${STORE}.ListWorkspaces`)) ?? [];
}

export async function insertWorkspace(w: Workspace): Promise<void> {
  await callService<void>(`${STORE}.InsertWorkspace`, w);
}

export async function renameWorkspace(id: string, name: string): Promise<void> {
  await callService<void>(`${STORE}.RenameWorkspace`, id, name);
}

export async function deleteWorkspaceLocal(id: string): Promise<void> {
  await callService<void>(`${STORE}.DeleteWorkspace`, id);
}

// ---- folders ----
export async function listFolders(workspaceId: string): Promise<Folder[]> {
  return (await callService<Folder[]>(`${STORE}.ListFolders`, workspaceId)) ?? [];
}

export async function insertFolder(f: Folder): Promise<void> {
  await callService<void>(`${STORE}.InsertFolder`, f);
  emitLocalMutation(f.workspaceId);
}

/** Cascades to sub-folders and the hosts inside them. */
export async function updateFolder(f: Folder): Promise<void> {
  await callService<void>(`${STORE}.UpdateFolder`, f);
  emitLocalMutation(f.workspaceId);
}

export async function deleteFolder(id: string): Promise<void> {
  await callService<void>(`${STORE}.DeleteFolder`, id);
  emitLocalMutation();
}

// ---- hosts ----
export async function listHosts(workspaceId: string): Promise<Host[]> {
  const rows = (await callService<Host[]>(`${STORE}.ListHosts`, workspaceId)) ?? [];
  return rows.map((r) => ({
    ...r,
    authType: r.authType || "keychain",
    identity: r.identity || undefined,
    keychainId: r.keychainId || null,
    password: r.password || undefined,
    privateKey: r.privateKey || undefined,
    passphrase: r.passphrase || undefined,
  }));
}

export async function insertHost(h: Host): Promise<void> {
  await callService<void>(`${STORE}.InsertHost`, h);
  emitLocalMutation(h.workspaceId);
}

export async function updateHost(h: Host): Promise<void> {
  await callService<void>(`${STORE}.UpdateHost`, h);
  emitLocalMutation(h.workspaceId);
}

export async function deleteHost(id: string): Promise<void> {
  await callService<void>(`${STORE}.DeleteHost`, id);
  emitLocalMutation();
}

// ---- snippets ----
export async function listSnippets(): Promise<Snippet[]> {
  return (await callService<Snippet[]>(`${STORE}.ListSnippets`)) ?? [];
}

// ---- open tabs ----
export interface TabState {
  workspaceId: string;
  tabsJson: string;
  activeTabId: string;
}

export async function getOpenTabs(workspaceId: string): Promise<TabState> {
  return (
    (await callService<TabState>(`${STORE}.GetOpenTabs`, workspaceId)) ?? {
      workspaceId,
      tabsJson: "[]",
      activeTabId: "",
    }
  );
}

export async function saveOpenTabs(
  workspaceId: string,
  tabsJson: string,
  activeTabId: string,
): Promise<void> {
  await callService<void>(`${STORE}.SaveOpenTabs`, workspaceId, tabsJson, activeTabId);
}

// ---- keychain ----
export async function listKeychainItems(workspaceId: string): Promise<KeychainItem[]> {
  return (await callService<KeychainItem[]>(`${STORE}.ListKeychainItems`, workspaceId)) ?? [];
}

export async function insertKeychainItem(item: KeychainItem): Promise<void> {
  await callService<void>(`${STORE}.InsertKeychainItem`, item);
  emitLocalMutation(item.workspaceId);
}

export async function updateKeychainItem(item: KeychainItem): Promise<void> {
  await callService<void>(`${STORE}.UpdateKeychainItem`, item);
  emitLocalMutation(item.workspaceId);
}

export async function deleteKeychainItem(id: string): Promise<void> {
  await callService<void>(`${STORE}.DeleteKeychainItem`, id);
  emitLocalMutation();
}

export async function generateSSHKey(
  keyType: SSHKeyType,
  label: string,
  passphrase: string,
): Promise<GeneratedKeyPair> {
  return await callService<GeneratedKeyPair>(`${STORE}.GenerateSSHKey`, keyType, label, passphrase);
}

// ---- sftp ----
const SFTP = "github.com/kodahq-cloud/term/internal/sftp.Service";

export interface SftpFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modTime: string;
  kind: string;
}

export interface SftpListResult {
  path: string;
  sep: string;
  entries: SftpFileEntry[];
}

export interface SftpConnectResult {
  sessionId: string;
  homeDir: string;
  hostName: string;
}

export async function sftpLocalHomeDir(): Promise<string> {
  return await callService<string>(`${SFTP}.LocalHomeDir`);
}

export async function sftpListLocal(dir: string): Promise<SftpListResult> {
  return await callService<SftpListResult>(`${SFTP}.ListLocal`, dir);
}

export async function sftpMkdirLocal(dir: string): Promise<void> {
  await callService<void>(`${SFTP}.MkdirLocal`, dir);
}

export async function sftpDeleteLocal(target: string): Promise<void> {
  await callService<void>(`${SFTP}.DeleteLocal`, target);
}

export async function sftpRenameLocal(oldPath: string, newPath: string): Promise<void> {
  await callService<void>(`${SFTP}.RenameLocal`, oldPath, newPath);
}

export async function sftpConnectHost(hostId: string): Promise<SftpConnectResult> {
  return await callService<SftpConnectResult>(`${SFTP}.ConnectHost`, hostId);
}

export async function sftpDisconnectHost(sessionId: string): Promise<void> {
  await callService<void>(`${SFTP}.DisconnectHost`, sessionId);
}

export async function sftpListRemote(sessionId: string, dir: string): Promise<SftpListResult> {
  return await callService<SftpListResult>(`${SFTP}.ListRemote`, sessionId, dir);
}

export async function sftpMkdirRemote(sessionId: string, dir: string): Promise<void> {
  await callService<void>(`${SFTP}.MkdirRemote`, sessionId, dir);
}

export async function sftpDeleteRemote(sessionId: string, target: string): Promise<void> {
  await callService<void>(`${SFTP}.DeleteRemote`, sessionId, target);
}

export async function sftpRenameRemote(sessionId: string, oldPath: string, newPath: string): Promise<void> {
  await callService<void>(`${SFTP}.RenameRemote`, sessionId, oldPath, newPath);
}

export async function sftpTransferFile(
  srcKind: "local" | "remote",
  srcSessionId: string,
  srcPath: string,
  dstKind: "local" | "remote",
  dstSessionId: string,
  dstDir: string,
): Promise<void> {
  await callService<void>(`${SFTP}.TransferFile`, srcKind, srcSessionId, srcPath, dstKind, dstSessionId, dstDir);
}
