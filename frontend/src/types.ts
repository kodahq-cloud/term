export interface Workspace {
  id: string;
  name: string;
  dekEncrypted?: string;
  isSynced?: boolean;
  role?: string;
  revision?: number;
  updatedAt?: string;
}

export interface SyncResult {
  workspaceId: string;
  revision: number;
  updatedAt: string;
  pulled?: boolean;
}

export interface TeamMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  status: string;
  expiresAtUnix?: number;
  isExpired?: boolean;
}

export interface WorkspaceTeams {
  workspaceId: string;
  workspaceName: string;
  seatsLimit: number;
  seatsUsed: number;
  isExpired: boolean;
  members: TeamMember[];
}

export interface WorkspaceInvitation {
  id: string;
  workspaceId: string;
  workspaceName: string;
  inviterName: string;
  role: string;
  dekEncrypted?: string;
  inviteKey?: string;
  createdAt: string;
  expiresAtUnix?: number;
  isExpired?: boolean;
}

export interface Folder {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
}

export type HostAuthType = "keychain" | "password" | "private_key" | "identity_file";

export interface Host {
  id: string;
  workspaceId: string;
  folderId: string | null;
  name: string;
  host: string;
  user: string;
  port: number;
  authType?: HostAuthType;
  identity?: string;
  keychainId?: string | null;
  password?: string;
  privateKey?: string;
  passphrase?: string;
}

export interface User {
  id?: string;
  name: string;
  email: string;
  email_verified?: boolean;
  timezone?: string;
  language?: string;
  theme?: string;
  plan?: string;
  subscription_end_at?: string;
  recovery_code?: string;
}

export interface Session {
  user: User;
}

export type KeychainKind = "private_key" | "credentials";
export type SSHKeyType = "ED25519" | "ECDSA" | "RSA";

export interface KeychainItem {
  id: string;
  workspaceId: string;
  kind: KeychainKind; // "private_key" = Key, "credentials" = Identity
  name: string;
  username?: string;
  password?: string;
  privateKey?: string;
  publicKey?: string;
  keyType?: string;
  passphrase?: string;
  linkedKeyId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface GeneratedKeyPair {
  keyType: SSHKeyType;
  privateKey: string;
  publicKey: string;
}

export type PortForwardKind = "local" | "remote" | "dynamic";
export type PortForwardState = "idle" | "connecting" | "active" | "error";

export interface PortForward {
  id: string;
  workspaceId: string;
  name: string;
  kind: PortForwardKind;
  hostId: string;
  bindAddress: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PortForwardStatus {
  id: string;
  status: PortForwardState;
  error?: string;
}

export type Status = "connecting" | "connected" | "error" | "idle";
export type Nav = "hosts" | "keychain" | "port-forwarding" | "snippets" | "known-hosts" | "sftp" | "workspace" | "invoices" | "help";

export interface Pane {
  id: string;
  host: Host | null; // null = local shell
}

export interface Tab {
  id: string;
  title: string;
  dir: "row" | "column";
  panes: Pane[];
  focused: string;
}

export interface Snippet {
  id?: number;
  label: string;
  cmd: string;
  createdAt?: string;
}

export interface KnownHost {
  id: string;
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  publicKey: string;
  source: string;
  createdAt?: string;
  updatedAt?: string;
}

export const DEFAULT_SNIPPETS: Snippet[] = [
  { label: "Docker: running containers", cmd: "docker ps" },
  { label: "Docker: compose logs (follow)", cmd: "docker compose logs -f --tail=100" },
  { label: "Tail syslog", cmd: "sudo tail -f /var/log/syslog" },
  { label: "Disk usage", cmd: "df -h" },
  { label: "Memory usage", cmd: "free -h" },
  { label: "Restart nginx", cmd: "sudo systemctl restart nginx" },
];

export const uid = () => crypto.randomUUID();
