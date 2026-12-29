import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  deleteKeychainItem,
  generateSSHKey,
  insertKeychainItem,
  listHosts,
  listKeychainItems,
  updateKeychainItem,
} from "../db";
import { Host, KeychainItem, SSHKeyType, uid } from "../types";
import { useI18n } from "../i18n";
import { ContextMenu } from "./ContextMenu";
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
  const { t } = useI18n();
  const [items, setItems] = useState<KeychainItem[]>([]);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [confirm, setConfirm] = useState<KeychainItem | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: KeychainItem } | null>(null);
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
    if (hostCount > 0) parts.push(`${hostCount} ${hostCount === 1 ? t("hosts.hostSingular").toLowerCase() : t("hosts.hostPlural").toLowerCase()}`);
    if (idCount > 0) parts.push(`${idCount} ${t("keychain.identities").toLowerCase()}`);
    return parts.length ? t("keychain.usedBy", { summary: parts.join(", ") }) : "";
  };

  const renderCard = (item: KeychainItem) => {
    const isKey = item.kind === "private_key";
    const isOpen = !isKey && revealed.has(item.id);
    const usage = usageSummary(item);
    const linkedKey = !isKey && item.linkedKeyId ? keyMap.get(item.linkedKeyId) : undefined;
    const subtitle = isKey
      ? item.keyType
        ? t("keychain.typeLabel", { type: item.keyType })
        : t("keychain.sshKey")
      : linkedKey
        ? t("keychain.keyWithName", { name: linkedKey.name })
        : item.username
          ? t("keychain.userWithName", { name: item.username })
          : t("keychain.noAuthMethod");

    return (
      <div
        key={item.id}
        className={`group py-3.5 px-4 bg-elevated border rounded-[14px] transition-colors hover:border-primary ${
          isOpen ? "col-span-full border-primary" : "border-transparent"
        }`}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setCtxMenu({ x: e.clientX, y: e.clientY, item });
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div
            className={`flex items-center gap-3 min-w-0 flex-1 ${isKey ? "cursor-default" : "cursor-pointer"}`}
            onClick={isKey ? undefined : () => toggleReveal(item.id)}
          >
            <span className="size-10 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-primary text-white">
              <Icon name={isKey ? "key" : "user"} size={18} />
            </span>
            <div className="min-w-0">
              <div className="font-semibold text-ui leading-snug truncate">{item.name}</div>
              <span className="block text-label text-muted-foreground truncate mt-0.5">
                {subtitle}
                {usage ? ` · ${usage}` : ""}
              </span>
            </div>
          </div>
          <div className={`flex gap-0.5 shrink-0 transition-opacity ${isOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}>
            {!isKey && (
              <Button
                variant="ghost"
                size="icon"
                title={isOpen ? t("keychain.hideDetails") : t("keychain.showDetails")}
                onClick={() => toggleReveal(item.id)}
              >
                <Icon name={isOpen ? "eyeOff" : "eye"} size={14} />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              title={t("common.edit")}
              onClick={() => setModal(isKey ? { type: "key", item } : { type: "identity", item })}
            >
              <Icon name="edit" size={14} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="hover:text-destructive hover:bg-destructive/15"
              title={t("common.delete")}
              onClick={() => setConfirm(item)}
            >
              <Icon name="trash" size={14} />
            </Button>
          </div>
        </div>

        {isOpen && (
          <div className="flex flex-col gap-2 border-t border-border pt-3 mt-3">
            <div className="flex items-start gap-3">
              <span className="w-24 shrink-0 text-xs text-muted-foreground pt-1">{t("keychain.username")}</span>
              <div className="flex-1 min-w-0 flex items-start justify-between gap-2.5">
                <code className="py-1 px-2 bg-background border border-border rounded-md text-xs select-text font-mono">{item.username || "—"}</code>
                {item.username && (
                  <Button variant="secondary" size="sm" onClick={() => copyText(item.id + ":u", item.username || "")}>
                    <Icon name="copy" size={12} /> {copied === item.id + ":u" ? t("common.copied") : t("common.copy")}
                  </Button>
                )}
              </div>
            </div>
            {linkedKey ? (
              <div className="flex items-start gap-3">
                <span className="w-24 shrink-0 text-xs text-muted-foreground pt-1">{t("keychain.authKey")}</span>
                <div className="flex-1 min-w-0 flex items-start justify-between gap-2.5">
                  <code className="py-1 px-2 bg-background border border-border rounded-md text-xs select-text font-mono">
                    {linkedKey.name}
                    {linkedKey.keyType ? ` (${linkedKey.keyType})` : ""}
                  </code>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3">
                <span className="w-24 shrink-0 text-xs text-muted-foreground pt-1">{t("keychain.password")}</span>
                <div className="flex-1 min-w-0 flex items-start justify-between gap-2.5">
                  <code className="py-1 px-2 bg-background border border-border rounded-md text-xs select-text font-mono">{item.password || "—"}</code>
                  {item.password && (
                    <Button variant="secondary" size="sm" onClick={() => copyText(item.id + ":p", item.password || "")}>
                      <Icon name="copy" size={12} /> {copied === item.id + ":p" ? t("common.copied") : t("common.copy")}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex-1 size-full overflow-y-auto py-7 px-8">
      <div className="flex items-center justify-start gap-5 flex-wrap mb-4.5">
        <div className="flex gap-2 shrink-0">
          <div className="relative inline-flex" ref={menuRef}>
            <Button
              className="rounded-r-none border-r border-white/22"
              onClick={() => {
                setMenuOpen(false);
                setModal({ type: "key" });
              }}
            >
              <Icon name="plus" size={14} /> {t("keychain.newKey")}
            </Button>
            <Button
              className="rounded-l-none px-2"
              aria-label={t("keychain.moreKeyOptions")}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Icon name="chevronDown" size={14} />
            </Button>
            {menuOpen && (
              <div className="absolute left-0 top-[calc(100%+6px)] min-w-46 bg-surface border border-border rounded-[10px] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)] z-70">
                <button
                  className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                  onClick={() => {
                    setMenuOpen(false);
                    setModal({ type: "generate" });
                  }}
                >
                  <Icon name="key" size={15} /> {t("keychain.generateKey")}
                </button>
                <button
                  className="w-full flex items-center gap-2 py-2 px-2.5 bg-transparent border-0 rounded-md text-left hover:bg-primary/14"
                  onClick={() => {
                    setMenuOpen(false);
                    setModal({ type: "identity" });
                  }}
                >
                  <Icon name="user" size={15} /> {t("keychain.newIdentity")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl flex flex-col items-center justify-center gap-2 w-full min-h-65 py-14 px-6 text-center text-muted-foreground">
          <Icon name="key" size={28} />
          <div className="font-semibold text-foreground">{t("keychain.emptyTitle")}</div>
          <div className="text-muted-foreground">
            {t("keychain.emptyDesc")}
          </div>
          <div className="flex items-center justify-center gap-2 mt-2">
            <Button size="sm" onClick={() => setModal({ type: "generate" })}>
              <Icon name="key" size={13} /> {t("keychain.generateKey")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setModal({ type: "key" })}>
              <Icon name="upload" size={13} /> {t("keychain.importKey")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setModal({ type: "identity" })}>
              <Icon name="user" size={13} /> {t("keychain.newIdentity")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-5.5">
          {keys.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h2 className="m-0 text-ui font-bold text-foreground">{t("keychain.keys")}</h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,360px))] gap-3">{keys.map(renderCard)}</div>
            </section>
          )}
          {identities.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h2 className="m-0 text-ui font-bold text-foreground">{t("keychain.identities")}</h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,360px))] gap-3">{identities.map(renderCard)}</div>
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
          title={t("keychain.deleteTitle")}
          message={t("keychain.deleteConfirm", { name: confirm.name })}
          onClose={() => setConfirm(null)}
          onConfirm={handleDelete}
        />
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: t("common.edit"),
              icon: "edit",
              onClick: () => {
                const it = ctxMenu.item;
                setModal(it.kind === "private_key" ? { type: "key", item: it } : { type: "identity", item: it });
              },
            },
            {
              label: t("common.delete"),
              icon: "trash",
              danger: true,
              separatorBefore: true,
              onClick: () => setConfirm(ctxMenu.item),
            },
          ]}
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
  const { t } = useI18n();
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
    <Dialog open onClose={onClose} className="w-[60vw] min-w-[min(600px,calc(100vw-32px))] max-w-[calc(100vw-32px)]" ariaLabel={initial ? t("keychain.editKey") : t("keychain.newKey")}>
      <form onSubmit={submit} className="flex flex-col min-h-0 flex-1">
        <DialogHeader>
          <DialogTitle>{initial ? t("keychain.editKey") : t("keychain.newKey")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="kc-key-label">{t("keychain.label")}</Label>
            <Input
              id="kc-key-label"
              autoFocus
              placeholder="e.g. prod-ssh-key"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>{t("modal.privateKeyLabel")}</Label>
              <Button variant="secondary" size="sm" onClick={() => privFileRef.current?.click()}>
                <Icon name="upload" size={12} /> {t("modal.importFile")}
              </Button>
              <input
                ref={privFileRef}
                type="file"
                hidden
                onChange={(e) => readFileInto(e.target.files?.[0], setPrivateKey, true)}
              />
            </div>
            <textarea
              className="font-mono"
              rows={8}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----"
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>{t("keychain.publicKeyOptional")}</Label>
              <Button variant="secondary" size="sm" onClick={() => pubFileRef.current?.click()}>
                <Icon name="upload" size={12} /> {t("keychain.importPub")}
              </Button>
              <input
                ref={pubFileRef}
                type="file"
                accept=".pub,text/plain"
                hidden
                onChange={(e) => readFileInto(e.target.files?.[0], setPublicKey)}
              />
            </div>
            <textarea
              className="font-mono"
              rows={5}
              placeholder="ssh-ed25519 AAAA... user@host"
              value={publicKey}
              onChange={(e) => setPublicKey(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="kc-key-pass">{t("modal.passphraseOptional")}</Label>
            <div className="relative flex items-center">
              <input
                id="kc-key-pass"
                className="pr-9"
                type={showPass ? "text" : "password"}
                placeholder={t("keychain.passphrase")}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <button
                type="button"
                className="absolute right-1.5 bg-transparent border-0 text-muted-foreground p-1 inline-flex rounded-md hover:text-foreground hover:bg-border"
                onClick={() => setShowPass((v) => !v)}
              >
                <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
              </button>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit">{t("common.save")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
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
  const { t } = useI18n();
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
    <Dialog open onClose={onClose} className="w-[60vw] min-w-[min(520px,calc(100vw-32px))] max-w-[calc(100vw-32px)]" ariaLabel={t("keychain.generateKeyTitle")}>
      <form onSubmit={submit} className="flex flex-col min-h-0 flex-1">
        <DialogHeader>
          <DialogTitle>{t("keychain.generateKeyTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5">{error}</div>}

          <div className="bg-elevated border border-border rounded-[10px] p-3 flex flex-col gap-2.5">
            <div className="space-y-1.5">
              <Label htmlFor="kc-gen-label">{t("keychain.label")}</Label>
              <Input
                id="kc-gen-label"
                autoFocus
                placeholder="e.g. prod-ed25519"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>{t("keychain.keyType")}</Label>
              <div className="grid grid-cols-3 border border-border rounded-lg overflow-hidden bg-surface">
                {(["ED25519", "ECDSA", "RSA"] as SSHKeyType[]).map((kt, idx) => (
                  <button
                    key={kt}
                    type="button"
                    className={`border-0 py-2 px-1.5 text-xs font-semibold ${
                      idx < 2 ? "border-r border-border" : ""
                    } ${
                      keyType === kt
                        ? "bg-primary text-white"
                        : "bg-transparent text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => setKeyType(kt)}
                  >
                    {kt}
                  </button>
                ))}
              </div>
              <div className="text-label text-muted-foreground">{KEY_TYPE_INFO[keyType]}</div>
            </div>
          </div>

          <div className="bg-elevated border border-border rounded-[10px] p-3 flex flex-col gap-2.5">
            <div className="relative flex items-center">
              <input
                className="pr-9"
                type={showPass ? "text" : "password"}
                placeholder={t("keychain.passphrase")}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <button
                type="button"
                className="absolute right-1.5 bg-transparent border-0 text-muted-foreground p-1 inline-flex rounded-md hover:text-foreground hover:bg-border"
                onClick={() => setShowPass((v) => !v)}
              >
                <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
              </button>
            </div>

            <label className="relative flex items-center justify-between gap-3 text-xs text-foreground cursor-pointer select-none">
              <span>{t("keychain.savePassphrase")}</span>
              <input
                type="checkbox"
                className="peer sr-only"
                checked={savePassphrase}
                onChange={(e) => setSavePassphrase(e.target.checked)}
              />
              <span className="relative w-9 h-5 rounded-full bg-border-strong transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-foreground after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4" />
            </label>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? t("keychain.generating") : t("keychain.generateSave")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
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
  const { t } = useI18n();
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
    <Dialog open onClose={onClose} className="w-[60vw] min-w-[min(520px,calc(100vw-32px))] max-w-[calc(100vw-32px)]" ariaLabel={initial ? t("keychain.editIdentity") : t("keychain.newIdentity")}>
      <form onSubmit={submit} className="flex flex-col min-h-0 flex-1">
        <DialogHeader>
          <DialogTitle>{initial ? t("keychain.editIdentity") : t("keychain.newIdentity")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="kc-id-label">{t("keychain.label")}</Label>
            <Input
              id="kc-id-label"
              autoFocus
              placeholder="e.g. prod-root"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="kc-id-user">{t("keychain.username")}</Label>
            <Input
              id="kc-id-user"
              placeholder="e.g. root"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border text-xs transition-colors ${
                authMode === "key"
                  ? "border-primary bg-primary/14 text-primary font-semibold"
                  : "border-border bg-background text-muted-foreground hover:text-foreground hover:border-border-strong"
              }`}
              onClick={() => setAuthMode("key")}
            >
              <Icon name="key" size={14} /> {t("keychain.useKey")}
            </button>
            <button
              type="button"
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border text-xs transition-colors ${
                authMode === "password"
                  ? "border-primary bg-primary/14 text-primary font-semibold"
                  : "border-border bg-background text-muted-foreground hover:text-foreground hover:border-border-strong"
              }`}
              onClick={() => setAuthMode("password")}
            >
              <Icon name="lock" size={14} /> {t("keychain.usePassword")}
            </button>
          </div>

          {authMode === "key" ? (
            <div className="space-y-1.5">
              <Label htmlFor="kc-id-key">{t("keychain.key")}</Label>
              <select id="kc-id-key" value={linkedKeyId} onChange={(e) => setLinkedKeyId(e.target.value)}>
                <option value="">{t("keychain.selectKey")}</option>
                {keys.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}{k.keyType ? ` (${k.keyType})` : ""}
                  </option>
                ))}
              </select>
              {keys.length === 0 && (
                <div className="text-label text-muted-foreground">{t("keychain.noKeysHint")}</div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="kc-id-pass">{t("keychain.password")}</Label>
              <div className="relative flex items-center">
                <input
                  id="kc-id-pass"
                  className="pr-9"
                  type={showPass ? "text" : "password"}
                  placeholder={t("keychain.password")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="absolute right-1.5 bg-transparent border-0 text-muted-foreground p-1 inline-flex rounded-md hover:text-foreground hover:bg-border"
                  onClick={() => setShowPass((v) => !v)}
                >
                  <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
                </button>
              </div>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit">{t("common.save")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
