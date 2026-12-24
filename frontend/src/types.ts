export interface Workspace {
  id: string;
  name: string;
}

export interface Folder {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
}

export interface Host {
  id: string;
  workspaceId: string;
  folderId: string | null;
  name: string;
  host: string;
  user: string;
  port: number;
  identity?: string;
  keychainId?: string | null;
}

export interface User {
  id?: string;
  name: string;
  email: string;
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

export type Status = "connecting" | "connected" | "error" | "idle";
export type Nav = "hosts" | "keychain" | "sftp" | "workspace" | "invoices";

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
  label: string;
  cmd: string;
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
