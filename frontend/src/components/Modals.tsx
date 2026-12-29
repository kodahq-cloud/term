import { useEffect, useRef, useState } from "react";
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
import { useI18n } from "../i18n";
import type { Folder, Host, HostAuthType, KeychainItem, Snippet } from "../types";
import { uid } from "../types";
import { Icon } from "./Icon";

function Overlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 bg-black/55 flex justify-center items-start pt-[12vh] z-100" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>{children}</div>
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

const AUTH_TYPE_OPTIONS: { value: HostAuthType; labelKey: string }[] = [
  { value: "keychain", labelKey: "modal.auth.keychain" },
  { value: "password", labelKey: "modal.auth.password" },
  { value: "private_key", labelKey: "modal.auth.privateKey" },
  { value: "identity_file", labelKey: "modal.auth.keyFile" },
];

export function HostModal({ workspaceId, folders, keychainItems, initial, defaultFolderId, onClose, onSave }: HostModalProps) {
  const { t } = useI18n();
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
        className="w-110 max-w-[calc(100vw-32px)] bg-surface border border-border rounded-xl p-4.5 shadow-[0_20px_50px_rgba(0,0,0,0.55)]"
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
        <h2 className="text-base font-semibold mb-3">{initial ? t("modal.editHost") : t("modal.newHost")}</h2>
        <div className="mb-2.5"><label className="block text-label text-muted-foreground mb-1">{t("modal.name")}</label><input autoFocus value={f.name} onChange={set("name")} placeholder="api-prod-1" /></div>
        <div className="flex gap-2">
          <div className="mb-2.5 flex-3"><label className="block text-label text-muted-foreground mb-1">{t("modal.hostIp")}</label><input value={f.host} onChange={set("host")} placeholder="10.0.0.5" /></div>
          <div className="mb-2.5 flex-1"><label className="block text-label text-muted-foreground mb-1">{t("modal.port")}</label><input value={f.port} onChange={set("port")} /></div>
        </div>
        <div className="mb-2.5">
          <label className="block text-label text-muted-foreground mb-1">{t("modal.authType")}</label>
          <div className="grid grid-cols-4 border border-border rounded-lg overflow-hidden bg-surface">
            {AUTH_TYPE_OPTIONS.map((opt, idx) => (
              <button
                key={opt.value}
                type="button"
                className={`border-0 py-2 px-1.5 text-xs font-semibold ${
                  idx < AUTH_TYPE_OPTIONS.length - 1 ? "border-r border-border" : ""
                } ${
                  f.authType === opt.value
                    ? "bg-primary text-white"
                    : "bg-transparent text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setF((prev) => ({ ...prev, authType: opt.value }))}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </div>
        {f.authType === "keychain" && (
          <div className="mb-2.5">
            <label className="block text-label text-muted-foreground mb-1">{t("modal.keychainLabel")}</label>
            <select value={f.keychainId} onChange={set("keychainId")}>
              <option value="">{t("modal.keychainNone")}</option>
              {keychainItems.map((kc) => (
                <option key={kc.id} value={kc.id}>
                  {kc.kind === "private_key"
                    ? `${t("keychain.key")} · ${kc.name}${kc.keyType ? ` (${kc.keyType})` : ""}`
                    : `${t("keychain.identities")} · ${kc.name}${kc.username ? ` (${kc.username})` : ""}`}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex gap-2">
          <div className="mb-2.5 flex-1">
            <label className="block text-label text-muted-foreground mb-1">{t("modal.user")}{selectedKeychain?.username ? ` ${t("modal.fromKeychain")}` : ""}</label>
            <input
              value={f.user}
              onChange={set("user")}
              disabled={!!selectedKeychain?.username}
            />
          </div>
          <div className="mb-2.5 flex-1">
            <label className="block text-label text-muted-foreground mb-1">{t("modal.group")}</label>
            <select value={f.folderId} onChange={set("folderId")}>
              <option value=""></option>
              {folderOptions(folders).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        </div>
        {f.authType === "password" && (
          <div className="mb-2.5">
            <label className="block text-label text-muted-foreground mb-1">{t("modal.auth.password")}</label>
            <div className="relative flex items-center">
              <input
                className="pr-9"
                type={showPass ? "text" : "password"}
                value={f.password}
                onChange={set("password")}
                placeholder={t("modal.sshPasswordPlaceholder")}
              />
              <button type="button" className="absolute right-1.5 bg-transparent border-0 text-muted-foreground p-1 inline-flex rounded-md hover:text-foreground hover:bg-border cursor-pointer" onClick={() => setShowPass((v) => !v)}>
                <Icon name={showPass ? "eyeOff" : "eye"} size={15} />
              </button>
            </div>
          </div>
        )}
        {f.authType === "private_key" && (
          <>
            <div className="mb-2.5">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-label text-muted-foreground m-0">{t("modal.privateKeyLabel")}</label>
                <Button variant="secondary" size="sm" onClick={() => privFileRef.current?.click()}>
                  <Icon name="upload" size={12} /> {t("modal.importFile")}
                </Button>
                <input
                  ref={privFileRef}
                  type="file"
                  hidden
                  onChange={(e) => readKeyFile(e.target.files?.[0])}
                />
              </div>
              <textarea
                className="font-mono"
                rows={5}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;...&#10;-----END OPENSSH PRIVATE KEY-----"
                value={f.privateKey}
                onChange={set("privateKey")}
              />
            </div>
            <div className="mb-2.5">
              <label className="block text-label text-muted-foreground mb-1">{t("modal.passphraseOptional")}</label>
              <div className="relative flex items-center">
                <input
                  className="pr-9"
                  type={showPassphrase ? "text" : "password"}
                  value={f.passphrase}
                  onChange={set("passphrase")}
                  placeholder={t("modal.keyPassphrasePlaceholder")}
                />
                <button type="button" className="absolute right-1.5 bg-transparent border-0 text-muted-foreground p-1 inline-flex rounded-md hover:text-foreground hover:bg-border cursor-pointer" onClick={() => setShowPassphrase((v) => !v)}>
                  <Icon name={showPassphrase ? "eyeOff" : "eye"} size={15} />
                </button>
              </div>
            </div>
          </>
        )}
        {f.authType === "identity_file" && (
          <div className="mb-2.5">
            <label className="block text-label text-muted-foreground mb-1">{t("modal.identityFile")}</label>
            <input value={f.identity} onChange={set("identity")} placeholder="~/.ssh/id_ed25519" />
          </div>
        )}
        <div className="flex justify-end gap-2 mt-3.5">
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!valid}>{t("common.save")}</Button>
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
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [parentId, setParentId] = useState(initial ? initial.parentId ?? "" : defaultParentId ?? "");
  const availableFolders = initial ? folders.filter((f) => f.id !== initial.id) : folders;
  return (
    <Dialog open onClose={onClose} className="max-w-110" ariaLabel={initial ? t("modal.editGroup") : t("modal.newGroup")}>
      <form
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
        <DialogHeader>
          <DialogTitle>{initial ? t("modal.editGroup") : t("modal.newGroup")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="folder-name">{t("modal.name")}</Label>
            <Input
              id="folder-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="folder-parent">{t("modal.group")}</Label>
            <select id="folder-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value=""></option>
              {folderOptions(availableFolders).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!name.trim()}>{initial ? t("common.save") : t("common.create")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function ConfirmModal({ title, message, onClose, onConfirm }: { title: string; message: string; onClose: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open onClose={onClose} className="max-w-105" ariaLabel={title}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <p className="m-0 text-xs text-muted-foreground leading-relaxed">{message}</p>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="destructive" autoFocus onClick={onConfirm}>{t("common.delete")}</Button>
      </DialogFooter>
    </Dialog>
  );
}

export function Palette({ snippets, onClose, onRun }: { snippets: Snippet[]; onClose: () => void; onRun: (cmd: string) => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const items = snippets.filter((s) => (s.label + s.cmd).toLowerCase().includes(q.toLowerCase()));
  return (
    <Overlay onClose={onClose}>
      <div className="w-130 max-w-[calc(100vw-32px)] bg-surface border border-border rounded-xl p-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
        <input
          autoFocus
          placeholder={t("modal.runSnippetPlaceholder")}
          value={q}
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") setSel((s) => Math.min(s + 1, items.length - 1));
            else if (e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
            else if (e.key === "Enter" && items[sel]) onRun(items[sel].cmd);
          }}
        />
        <ul className="list-none mt-2 mb-0 p-0 max-h-80 overflow-y-auto">
          {items.map((s, i) => (
            <li
              key={s.cmd}
              className={`flex justify-between gap-3 py-2 px-2.5 rounded-md cursor-pointer ${i === sel ? "bg-primary/14" : ""}`}
              onClick={() => onRun(s.cmd)}
            >
              <span>{s.label}</span>
              <code className="font-mono text-muted-foreground text-xs">{s.cmd}</code>
            </li>
          ))}
        </ul>
      </div>
    </Overlay>
  );
}
