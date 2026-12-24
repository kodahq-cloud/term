import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteKeychainItem,
  generateSSHKey,
  insertKeychainItem,
  listHosts,
  listKeychainItems,
  updateKeychainItem,
} from "../db";
import { Host, KeychainItem, SSHKeyType, uid } from "../types";
import { Icon } from "./Icon";
import { ConfirmModal } from "./Modals";

interface Props {
  workspaceId: string;
}

type ModalState =
  | { type: "key"; item?: KeychainItem }
  | { type: "generate" }
  | { type: "identity"; item?: KeychainItem }
  | null;

const KEY_TYPE_INFO: Record<SSHKeyType, string> = {
  ED25519: "OpenSSH 6.5+",
  ECDSA: "NIST P-256 · OpenSSH 5.7+",
  RSA: "4096-bit · Legacy compatible",
};

function detectKeyType(pem: string): string {
  const s = pem.toUpperCase();
  if (s.includes("ED25519")) return "ED25519";
  if (s.includes("ECDSA") || s.includes("BEGIN EC PRIVATE KEY")) return "ECDSA";
  if (s.includes("RSA")) return "RSA";
  return "";
}

export default function KeychainView({ workspaceId }: Props) {
  const [items, setItems] = useState<KeychainItem[]>([]);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [confirm, setConfirm] = useState<KeychainItem | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    const [list, hostList] = await Promise.all([
      listKeychainItems(workspaceId),
      listHosts(workspaceId),
    ]);
    setItems(list);
    setHosts(hostList);
  }, [workspaceId]);

  useEffect(() => {
    reload().catch(console.error);
  }, [reload]);

  useEffect(() => {
    if (!menuOpen) return;
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [menuOpen]);

  const keys = useMemo(() => items.filter((i) => i.kind === "private_key"), [items]);
  const identities = useMemo(() => items.filter((i) => i.kind === "credentials"), [items]);
  const keyMap = useMemo(() => new Map(keys.map((k) => [k.id, k])), [keys]);

  const toggleReveal = (id: string) =>
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const copyText = (key: string, text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(key);
    window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1400);
  };

  const handleSave = async (item: KeychainItem) => {
    try {
      const exists = items.some((x) => x.id === item.id);
      if (exists) await updateKeychainItem(item);
      else await insertKeychainItem(item);
      await reload();
    } catch (e) {
      console.error(e);
    }
    setModal(null);
  };

  const handleDelete = async () => {
    if (!confirm) return;
    try {
      await deleteKeychainItem(confirm.id);
      await reload();
    } catch (e) {
      console.error(e);
    }
    setConfirm(null);
  };

  const usageSummary = (item: KeychainItem) => {
    const hostCount = hosts.filter((h) => h.keychainId === item.id).length;
    const idCount = item.kind === "private_key"
      ? identities.filter((id) => id.linkedKeyId === item.id).length
      : 0;
    const parts: string[] = [];
    if (hostCount > 0) parts.push(`${hostCount} ${hostCount === 1 ? "host" : "hosts"}`);
    if (idCount > 0) parts.push(`${idCount} ${idCount === 1 ? "identity" : "identities"}`);
    return parts.length ? `Used by ${parts.join(", ")}` : "";
  };

  const renderCard = (item: KeychainItem) => {
    const isOpen = revealed.has(item.id);
    const isKey = item.kind === "private_key";
    const usage = usageSummary(item);
    const linkedKey = !isKey && item.linkedKeyId ? keyMap.get(item.linkedKeyId) : undefined;
    const subtitle = isKey
      ? item.keyType
        ? `Type ${item.keyType}`
        : "SSH key"
      : linkedKey
        ? `Key (${linkedKey.name})`
        : item.username
          ? `User ${item.username}`
          : "No auth method";

    return (
      <div key={item.id} className={`card kc-card ${isOpen ? "open" : ""}`}>
        <div className="kc-card-head">
          <div className="kc-card-title" onClick={() => toggleReveal(item.id)}>
            <span className={`kc-icon ${isKey ? "key" : "cred"}`}>
              <Icon name={isKey ? "key" : "user"} size={18} />
            </span>
            <div className="kc-card-meta">
              <div className="strong kc-name">{item.name}</div>
              <span className="kc-badge">
                {subtitle}
                {usage ? ` · ${usage}` : ""}
              </span>
            </div>
          </div>
          <div className="kc-card-actions">
            <button
              className="icon-btn"
              title={isOpen ? "Hide details" : "Show details"}
              onClick={() => toggleReveal(item.id)}
            >
              <Icon name={isOpen ? "eyeOff" : "eye"} size={14} />
            </button>
            <button
              className="icon-btn"
              title="Edit"
              onClick={() => setModal(isKey ? { type: "key", item } : { type: "identity", item })}
            >
              <Icon name="edit" size={14} />
            </button>
            <button className="icon-btn danger" title="Delete" onClick={() => setConfirm(item)}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        </div>

        {isOpen && (isKey ? (
          <div className="kc-body">
            <div className="kc-row">
              <span className="kc-label">Private key</span>
              <div className="kc-secret-wrap">
                <pre className="kc-pre mono">{item.privateKey || "(empty)"}</pre>
                {item.privateKey && (
                  <button className="btn sm" onClick={() => copyText(item.id + ":pk", item.privateKey || "")}>
                    <Icon name="copy" size={12} /> {copied === item.id + ":pk" ? "Copied" : "Copy"}
                  </button>
                )}
              </div>
            </div>

            {item.publicKey ? (
              <div className="kc-row">
                <span className="kc-label">Public key</span>
                <div className="kc-secret-wrap">
                  <pre className="kc-pre mono">{item.publicKey}</pre>
                  <button className="btn sm" onClick={() => copyText(item.id + ":pub", item.publicKey || "")}>
                    <Icon name="copy" size={12} /> {copied === item.id + ":pub" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            ) : null}

            {item.passphrase ? (
              <div className="kc-row">
                <span className="kc-label">Passphrase</span>
                <div className="kc-secret-wrap">
                  <code className="mono">{item.passphrase}</code>
                  <button className="btn sm" onClick={() => copyText(item.id + ":pp", item.passphrase || "")}>
                    <Icon name="copy" size={12} /> {copied === item.id + ":pp" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="kc-body">
            <div className="kc-row">
              <span className="kc-label">Username</span>
              <div className="kc-secret-wrap">
                <code className="mono">{item.username || "—"}</code>
                {item.username && (
                  <button className="btn sm" onClick={() => copyText(item.id + ":u", item.username || "")}>
                    <Icon name="copy" size={12} /> {copied === item.id + ":u" ? "Copied" : "Copy"}
                  </button>
                )}
              </div>
            </div>
            {linkedKey ? (
              <div className="kc-row">
                <span className="kc-label">Auth key</span>
                <div className="kc-secret-wrap">
                  <code className="mono">
                    {linkedKey.name}
                    {linkedKey.keyType ? ` (${linkedKey.keyType})` : ""}
                  </code>
                </div>
              </div>
            ) : (
              <div className="kc-row">
                <span className="kc-label">Password</span>
                <div className="kc-secret-wrap">
                  <code className="mono">{item.password || "—"}</code>
                  {item.password && (
                    <button className="btn sm" onClick={() => copyText(item.id + ":p", item.password || "")}>
                      <Icon name="copy" size={12} /> {copied === item.id + ":p" ? "Copied" : "Copy"}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="keychain-page">
      <div className="kc-header">
        <div className="kc-header-actions">
          <div className="kc-split-btn" ref={menuRef}>
            <button
              className="btn primary kc-split-main"
              onClick={() => {
                setMenuOpen(false);
                setModal({ type: "key" });
              }}
            >
              <Icon name="plus" size={14} /> New key
            </button>
            <button
              className="btn primary kc-split-caret"
              aria-label="More key options"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Icon name="chevronDown" size={14} />
            </button>
            {menuOpen && (
              <div className="dropdown kc-split-menu">
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    setModal({ type: "generate" });
                  }}
                >
                  <Icon name="key" size={15} /> Generate key
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    setModal({ type: "identity" });
                  }}
                >
                  <Icon name="user" size={15} /> New Identity
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="card kc-empty">
          <Icon name="key" size={28} />
          <div className="strong">No keychain entries yet</div>
          <div className="muted">
            Add a key, generate a new key pair, or create a reusable identity.
          </div>
          <div className="explorer-empty-actions" style={{ marginTop: 8 }}>
            <button className="btn primary sm" onClick={() => setModal({ type: "generate" })}>
              <Icon name="key" size={13} /> Generate key
            </button>
            <button className="btn sm" onClick={() => setModal({ type: "key" })}>
              <Icon name="upload" size={13} /> Import key
            </button>
            <button className="btn sm" onClick={() => setModal({ type: "identity" })}>
              <Icon name="user" size={13} /> New Identity
            </button>
          </div>
        </div>
      ) : (
        <div className="kc-sections">
          {keys.length > 0 && (
            <section className="kc-section">
              <h2 className="kc-section-title">Keys</h2>
              <div className="kc-grid">{keys.map(renderCard)}</div>
            </section>
          )}
          {identities.length > 0 && (
            <section className="kc-section">
              <h2 className="kc-section-title">Identities</h2>
              <div className="kc-grid">{identities.map(renderCard)}</div>
            </section>
          )}
        </div>
      )}

      {modal?.type === "key" && (
        <KeyModal
          workspaceId={workspaceId}
          initial={modal.item}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {modal?.type === "generate" && (
        <GenerateKeyModal
          workspaceId={workspaceId}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {modal?.type === "identity" && (
        <IdentityModal
          workspaceId={workspaceId}
          keys={keys}
          initial={modal.item}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {confirm && (
        <ConfirmModal
          title="Delete keychain entry"
          message={`Delete "${confirm.name}" from Keychain?`}
          onClose={() => setConfirm(null)}
          onConfirm={handleDelete}
        />
      )}
    </div>
  );
}

/* ---- Add / Import Manual Key Modal ---- */
function KeyModal({
  workspaceId,
  initial,
  onClose,
  onSave,
}: {
  workspaceId: string;
  initial?: KeychainItem;
  onClose: () => void;
  onSave: (item: KeychainItem) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [privateKey, setPrivateKey] = useState(initial?.privateKey ?? "");
  const [publicKey, setPublicKey] = useState(initial?.publicKey ?? "");
  const [passphrase, setPassphrase] = useState(initial?.passphrase ?? "");
  const [showPass, setShowPass] = useState(false);
  const privFileRef = useRef<HTMLInputElement>(null);
  const pubFileRef = useRef<HTMLInputElement>(null);

  const readFileInto = (file: File | undefined, setter: (v: string) => void, autoLabel?: boolean) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? "").trim();
      setter(content);
      if (autoLabel && !name.trim()) {
        setName(file.name.replace(/\.(pem|key|pub)$/i, ""));
      }
    };
    reader.readAsText(file);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !privateKey.trim()) return;
    onSave({
      id: initial?.id ?? uid(),
      workspaceId: initial?.workspaceId ?? workspaceId,
      kind: "private_key",
      name: name.trim(),
      privateKey: privateKey.trim(),
      publicKey: publicKey.trim(),
      keyType: initial?.keyType || detectKeyType(privateKey) || detectKeyType(publicKey),
      passphrase,
    });
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal kc-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{initial ? "Edit key" : "New key"}</h2>

        <div className="field">
          <label>Label</label>
          <input
            autoFocus
            placeholder="e.g. prod-ssh-key"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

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
              onChange={(e) => readFileInto(e.target.files?.[0], setPrivateKey, true)}
            />
          </div>
          <textarea
            className="mono"
            rows={6}
            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----"
            value={privateKey}
            onChange={(e) => setPrivateKey(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <div className="kc-field-head">
            <label>Public key (optional)</label>
            <button type="button" className="btn sm" onClick={() => pubFileRef.current?.click()}>
              <Icon name="upload" size={12} /> Import .pub
            </button>
            <input
              ref={pubFileRef}
              type="file"
              accept=".pub,text/plain"
              hidden
              onChange={(e) => readFileInto(e.target.files?.[0], setPublicKey)}
            />
          </div>
          <textarea
            className="mono"
            rows={2}
            placeholder="ssh-ed25519 AAAA... user@host"
            value={publicKey}
            onChange={(e) => setPublicKey(e.target.value)}
          />
        </div>

        <div className="field">
          <label>Passphrase (optional)</label>
          <div className="kc-input-wrap">
            <input
              type={showPass ? "text" : "password"}
              placeholder="Passphrase"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
            <button type="button" className="kc-input-eye" onClick={() => setShowPass((v) => !v)}>
              <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
            </button>
          </div>
        </div>

        <div className="footer">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </div>
  );
}

/* ---- Generate SSH Key Modal (Termius-style) ---- */
function GenerateKeyModal({
  workspaceId,
  onClose,
  onSave,
}: {
  workspaceId: string;
  onClose: () => void;
  onSave: (item: KeychainItem) => void;
}) {
  const [label, setLabel] = useState("");
  const [keyType, setKeyType] = useState<SSHKeyType>("ED25519");
  const [passphrase, setPassphrase] = useState("");
  const [savePassphrase, setSavePassphrase] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalLabel = label.trim() || `${keyType.toLowerCase()}-key`;
    setBusy(true);
    setError(null);
    try {
      const pair = await generateSSHKey(keyType, finalLabel, passphrase);
      onSave({
        id: uid(),
        workspaceId,
        kind: "private_key",
        name: finalLabel,
        keyType: pair.keyType || keyType,
        privateKey: pair.privateKey,
        publicKey: pair.publicKey,
        passphrase: savePassphrase ? passphrase : "",
      });
    } catch (err: any) {
      setError(err?.message || String(err));
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal kc-gen-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Generate Key</h2>

        {error && <div className="error-box">{error}</div>}

        <div className="kc-gen-card">
          <div className="field">
            <label>Label</label>
            <input
              autoFocus
              placeholder="e.g. prod-ed25519"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label>Key type</label>
            <div className="kc-seg">
              {(["ED25519", "ECDSA", "RSA"] as SSHKeyType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`kc-seg-btn ${keyType === t ? "active" : ""}`}
                  onClick={() => setKeyType(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="kc-hint">{KEY_TYPE_INFO[keyType]}</div>
          </div>
        </div>

        <div className="kc-gen-card">
          <div className="field">
            <div className="kc-input-wrap">
              <input
                type={showPass ? "text" : "password"}
                placeholder="Passphrase"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <button type="button" className="kc-input-eye" onClick={() => setShowPass((v) => !v)}>
                <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
              </button>
            </div>
          </div>

          <label className="kc-toggle-row">
            <span>Save passphrase</span>
            <input
              type="checkbox"
              checked={savePassphrase}
              onChange={(e) => setSavePassphrase(e.target.checked)}
            />
            <span className="kc-switch" />
          </label>
        </div>

        <button type="submit" className="btn primary block" disabled={busy}>
          {busy ? "Generating..." : "Generate & save"}
        </button>
      </form>
    </div>
  );
}

/* ---- New / Edit Identity Modal ---- */
function IdentityModal({
  workspaceId,
  keys,
  initial,
  onClose,
  onSave,
}: {
  workspaceId: string;
  keys: KeychainItem[];
  initial?: KeychainItem;
  onClose: () => void;
  onSave: (item: KeychainItem) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [username, setUsername] = useState(initial?.username ?? "");
  const [authMode, setAuthMode] = useState<"key" | "password">(
    initial?.linkedKeyId ? "key" : initial?.password ? "password" : keys.length > 0 ? "key" : "password",
  );
  const [linkedKeyId, setLinkedKeyId] = useState(initial?.linkedKeyId ?? keys[0]?.id ?? "");
  const [password, setPassword] = useState(initial?.password ?? "");
  const [showPass, setShowPass] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !username.trim()) return;
    onSave({
      id: initial?.id ?? uid(),
      workspaceId: initial?.workspaceId ?? workspaceId,
      kind: "credentials",
      name: name.trim(),
      username: username.trim(),
      linkedKeyId: authMode === "key" && linkedKeyId ? linkedKeyId : null,
      password: authMode === "password" ? password : "",
    });
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal kc-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{initial ? "Edit identity" : "New Identity"}</h2>

        <div className="field">
          <label>Label</label>
          <input
            autoFocus
            placeholder="e.g. prod-root"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label>Username</label>
          <input
            placeholder="e.g. root"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>

        <div className="kc-kind-switch">
          <button
            type="button"
            className={`kc-kind-btn ${authMode === "key" ? "active" : ""}`}
            onClick={() => setAuthMode("key")}
          >
            <Icon name="key" size={14} /> Use Key
          </button>
          <button
            type="button"
            className={`kc-kind-btn ${authMode === "password" ? "active" : ""}`}
            onClick={() => setAuthMode("password")}
          >
            <Icon name="lock" size={14} /> Use Password
          </button>
        </div>

        {authMode === "key" ? (
          <div className="field">
            <label>Key</label>
            <select value={linkedKeyId} onChange={(e) => setLinkedKeyId(e.target.value)}>
              <option value="">(select a key)</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}{k.keyType ? ` (${k.keyType})` : ""}
                </option>
              ))}
            </select>
            {keys.length === 0 && (
              <div className="kc-hint">No keys saved yet. Create or generate a key first.</div>
            )}
          </div>
        ) : (
          <div className="field">
            <label>Password</label>
            <div className="kc-input-wrap">
              <input
                type={showPass ? "text" : "password"}
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="kc-input-eye" onClick={() => setShowPass((v) => !v)}>
                <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
              </button>
            </div>
          </div>
        )}

        <div className="footer">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </div>
  );
}
