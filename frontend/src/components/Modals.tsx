import { useRef, useState } from "react";
import type { Folder, Host, HostAuthType, KeychainItem, Snippet } from "../types";
import { uid } from "../types";
import { Icon } from "./Icon";

function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div onMouseDown={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

/** Folders flattened depth-first with an indented label, for <select>. */
export function folderOptions(folders: Folder[]): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const walk = (parent: string | null, depth: number) => {
    folders
      .filter((f) => f.parentId === parent)
      .forEach((f) => {
        out.push({ id: f.id, label: `${"\u00A0\u00A0".repeat(depth)}${depth ? "↳ " : ""}${f.name}` });
        walk(f.id, depth + 1);
      });
  };
  walk(null, 0);
  return out;
}

interface HostModalProps {
  workspaceId: string;
  folders: Folder[];
  keychainItems: KeychainItem[];
  initial?: Host;
  defaultFolderId: string | null;
  onClose: () => void;
  onSave: (h: Host) => void;
}

function resolveInitialAuthType(initial?: Host): HostAuthType {
  if (initial?.authType) return initial.authType;
  if (initial?.keychainId) return "keychain";
  if (initial?.password) return "password";
  if (initial?.privateKey) return "private_key";
  if (initial?.identity) return "identity_file";
  return "keychain";
}

const AUTH_TYPE_OPTIONS: { value: HostAuthType; label: string }[] = [
  { value: "keychain", label: "Keychain" },
  { value: "password", label: "Password" },
  { value: "private_key", label: "Private Key" },
  { value: "identity_file", label: "Key File" },
];

export function HostModal({ workspaceId, folders, keychainItems, initial, defaultFolderId, onClose, onSave }: HostModalProps) {
  const [f, setF] = useState({
    name: initial?.name ?? "",
    host: initial?.host ?? "",
    user: initial?.user ?? "root",
    port: String(initial?.port ?? 22),
    folderId: initial ? initial.folderId ?? "" : defaultFolderId ?? "",
    authType: resolveInitialAuthType(initial),
    identity: initial?.identity ?? "",
    keychainId: initial?.keychainId ?? "",
    password: initial?.password ?? "",
    privateKey: initial?.privateKey ?? "",
    passphrase: initial?.passphrase ?? "",
  });
  const [showPass, setShowPass] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const privFileRef = useRef<HTMLInputElement>(null);

  const selectedKeychain =
    f.authType === "keychain" ? keychainItems.find((k) => k.id === f.keychainId) : undefined;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const val = e.target.value;
    if (k === "keychainId") {
      const kc = keychainItems.find((x) => x.id === val);
      setF((prev) => ({
        ...prev,
        keychainId: val,
        user: kc?.username ? kc.username : prev.user,
      }));
      return;
    }
    setF((prev) => ({ ...prev, [k]: val }));
  };
  const readKeyFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? "").trim();
      setF((prev) => ({ ...prev, privateKey: content }));
    };
    reader.readAsText(file);
  };
  const valid = f.host.trim().length > 0;

  return (
    <Overlay onClose={onClose}>
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          const effectiveUser =
            selectedKeychain?.username
              ? selectedKeychain.username
              : f.user.trim() || "root";
          onSave({
            id: initial?.id ?? uid(),
            workspaceId,
            folderId: f.folderId || null,
            name: f.name.trim() || f.host.trim(),
            host: f.host.trim(),
            user: effectiveUser,
            port: Number(f.port) || 22,
            authType: f.authType,
            keychainId: f.authType === "keychain" ? f.keychainId || null : null,
            password: f.authType === "password" ? f.password : "",
            privateKey: f.authType === "private_key" ? f.privateKey.trim() : "",
            passphrase: f.authType === "private_key" ? f.passphrase : "",
            identity: f.authType === "identity_file" ? f.identity.trim() || undefined : undefined,
          });
        }}
      >
        <h2>{initial ? "Edit host" : "New host"}</h2>
        <div className="field"><label>Name</label><input autoFocus value={f.name} onChange={set("name")} placeholder="api-prod-1" /></div>
        <div className="row2">
          <div className="field" style={{ flex: 3 }}><label>Host / IP</label><input value={f.host} onChange={set("host")} placeholder="10.0.0.5" /></div>
          <div className="field" style={{ flex: 1 }}><label>Port</label><input value={f.port} onChange={set("port")} /></div>
        </div>
        <div className="field">
          <label>Authentication type</label>
          <div className="kc-seg" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
            {AUTH_TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`kc-seg-btn ${f.authType === opt.value ? "active" : ""}`}
                onClick={() => setF((prev) => ({ ...prev, authType: opt.value }))}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        {f.authType === "keychain" && (
          <div className="field">
            <label>Keychain (reusable across hosts)</label>
            <select value={f.keychainId} onChange={set("keychainId")}>
              <option value="">(none — configure manually)</option>
              {keychainItems.map((kc) => (
                <option key={kc.id} value={kc.id}>
                  {kc.kind === "private_key"
                    ? `Key · ${kc.name}${kc.keyType ? ` (${kc.keyType})` : ""}`
                    : `Identity · ${kc.name}${kc.username ? ` (${kc.username})` : ""}`}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="row2">
          <div className="field" style={{ flex: 1 }}>
            <label>User{selectedKeychain?.username ? " (from Keychain)" : ""}</label>
            <input
              value={f.user}
              onChange={set("user")}
              disabled={!!selectedKeychain?.username}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Group</label>
            <select value={f.folderId} onChange={set("folderId")}>
              <option value=""></option>
              {folderOptions(folders).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        </div>
        {f.authType === "password" && (
          <div className="field">
            <label>Password</label>
            <div className="kc-input-wrap">
              <input
                type={showPass ? "text" : "password"}
                value={f.password}
                onChange={set("password")}
                placeholder="SSH password"
              />
              <button type="button" className="kc-input-eye" onClick={() => setShowPass((v) => !v)}>
                <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
              </button>
            </div>
          </div>
        )}
        {f.authType === "private_key" && (
          <>
            <div className="field">
              <div className="kc-field-head">
                <label>Private key (PEM / OpenSSH)</label>
                <button type="button" className="btn sm" onClick={() => privFileRef.current?.click()}>
                  <Icon name="upload" size={12} /> Import file
                </button>
                <input
                  ref={privFileRef}
                  type="file"
                  hidden
                  onChange={(e) => readKeyFile(e.target.files?.[0])}
                />
              </div>
              <textarea
                className="mono"
                rows={5}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----"
                value={f.privateKey}
                onChange={set("privateKey")}
              />
            </div>
            <div className="field">
              <label>Passphrase (optional)</label>
              <div className="kc-input-wrap">
                <input
                  type={showPassphrase ? "text" : "password"}
                  value={f.passphrase}
                  onChange={set("passphrase")}
                  placeholder="Key passphrase"
                />
                <button type="button" className="kc-input-eye" onClick={() => setShowPassphrase((v) => !v)}>
                  <Icon name={showPassphrase ? "eyeOff" : "eye"} size={15} />
                </button>
              </div>
            </div>
          </>
        )}
        {f.authType === "identity_file" && (
          <div className="field">
            <label>Identity file</label>
            <input value={f.identity} onChange={set("identity")} placeholder="~/.ssh/id_ed25519" />
          </div>
        )}
        <div className="footer">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!valid}>Save</button>
        </div>
      </form>
    </Overlay>
  );
}

interface FolderModalProps {
  workspaceId: string;
  folders: Folder[];
  initial?: Folder;
  defaultParentId: string | null;
  onClose: () => void;
  onSave: (f: Folder) => void;
}

export function FolderModal({ workspaceId, folders, initial, defaultParentId, onClose, onSave }: FolderModalProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [parentId, setParentId] = useState(initial ? initial.parentId ?? "" : defaultParentId ?? "");
  const availableFolders = initial ? folders.filter((f) => f.id !== initial.id) : folders;
  return (
    <Overlay onClose={onClose}>
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) {
            onSave({
              id: initial?.id ?? uid(),
              workspaceId,
              parentId: parentId || null,
              name: name.trim(),
            });
          }
        }}
      >
        <h2>{initial ? "Edit group" : "New group"}</h2>
        <div className="field"><label>Name</label><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Production" /></div>
        <div className="field">
          <label>Group</label>
          <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value=""></option>
            {folderOptions(availableFolders).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <div className="footer">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>{initial ? "Save" : "Create"}</button>
        </div>
      </form>
    </Overlay>
  );
}

export function ConfirmModal({ title, message, onClose, onConfirm }: { title: string; message: string; onClose: () => void; onConfirm: () => void }) {
  return (
    <Overlay onClose={onClose}>
      <div className="modal">
        <h2>{title}</h2>
        <p className="muted">{message}</p>
        <div className="footer">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn danger" autoFocus onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </Overlay>
  );
}

export function Palette({ snippets, onClose, onRun }: { snippets: Snippet[]; onClose: () => void; onRun: (cmd: string) => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const items = snippets.filter((s) => (s.label + s.cmd).toLowerCase().includes(q.toLowerCase()));
  return (
    <Overlay onClose={onClose}>
      <div className="modal palette">
        <input
          autoFocus
          placeholder="Run a snippet…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") setSel((s) => Math.min(s + 1, items.length - 1));
            else if (e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
            else if (e.key === "Enter" && items[sel]) onRun(items[sel].cmd);
          }}
        />
        <ul>
          {items.map((s, i) => (
            <li key={s.cmd} className={i === sel ? "sel" : ""} onClick={() => onRun(s.cmd)}>
              <span>{s.label}</span><code>{s.cmd}</code>
            </li>
          ))}
        </ul>
      </div>
    </Overlay>
  );
}
