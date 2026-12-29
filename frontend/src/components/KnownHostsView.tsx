import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "../../../../core/ui";
import {
  clearKnownHosts,
  deleteKnownHost,
  importSystemKnownHosts,
  insertKnownHost,
  listKnownHosts,
  updateKnownHost,
} from "../db";
import { useI18n } from "../i18n";
import type { KnownHost } from "../types";
import { ContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";
import { ConfirmModal } from "./Modals";

export default function KnownHostsView() {
  const { t } = useI18n();
  const [items, setItems] = useState<KnownHost[]>([]);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<{ open: boolean; item?: KnownHost } | null>(null);
  const [confirm, setConfirm] = useState<KnownHost | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: KnownHost } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  const reload = useCallback(async () => {
    const list = await listKnownHosts();
    setItems(list);
  }, []);

  useEffect(() => {
    reload().catch(console.error);
  }, [reload]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.host.toLowerCase().includes(q) ||
        i.keyType.toLowerCase().includes(q) ||
        i.fingerprint.toLowerCase().includes(q) ||
        String(i.port).includes(q),
    );
  }, [items, query]);

  const copyText = (id: string, text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1400);
  };

  const handleSave = async (data: { id?: string; host: string; port: number; publicKey: string }) => {
    setNotice(null);
    try {
      if (data.id) {
        const existing = items.find((x) => x.id === data.id);
        await updateKnownHost({
          id: data.id,
          host: data.host,
          port: data.port,
          keyType: existing?.keyType ?? "",
          fingerprint: existing?.fingerprint ?? "",
          publicKey: data.publicKey,
          source: existing?.source ?? "app",
        });
      } else {
        await insertKnownHost({
          host: data.host,
          port: data.port,
          publicKey: data.publicKey,
          source: "app",
        });
      }
      await reload();
      setModal(null);
    } catch (e) {
      setNotice({ ok: false, msg: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleDelete = async () => {
    if (!confirm) return;
    setNotice(null);
    try {
      await deleteKnownHost(confirm.id);
      await reload();
    } catch (e) {
      setNotice({ ok: false, msg: e instanceof Error ? e.message : String(e) });
    }
    setConfirm(null);
  };

  const handleClear = async () => {
    setNotice(null);
    try {
      await clearKnownHosts();
      await reload();
    } catch (e) {
      setNotice({ ok: false, msg: e instanceof Error ? e.message : String(e) });
    }
    setConfirmClear(false);
  };

  const handleImport = async () => {
    setNotice(null);
    setImporting(true);
    try {
      const count = await importSystemKnownHosts();
      await reload();
      setNotice({
        ok: true,
        msg: count > 0 ? t("knownHosts.importedCount", { count: String(count) }) : t("knownHosts.importNone"),
      });
    } catch (e) {
      setNotice({ ok: false, msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex-1 size-full overflow-y-auto px-8 py-7">
      <div className="flex items-center justify-start gap-5 flex-wrap mb-4.5">
        <div className="flex items-center gap-2.5 w-full flex-wrap shrink-0">
          <Button onClick={() => setModal({ open: true })}>
            <Icon name="plus" size={14} /> {t("knownHosts.newHost")}
          </Button>
          <Button variant="secondary" onClick={handleImport} disabled={importing}>
            <Icon name="download" size={14} />
            {importing ? t("knownHosts.importing") : t("knownHosts.importSystem")}
          </Button>
          {items.length > 0 && (
            <Button variant="secondary" onClick={() => setConfirmClear(true)}>
              <Icon name="trash" size={14} /> {t("knownHosts.clearAll")}
            </Button>
          )}
          <div className="inline-flex items-center gap-1.75 h-8.5 px-2.5 min-w-55 rounded-lg border border-border bg-elevated text-muted-foreground">
            <Icon name="search" size={14} />
            <input
              className="flex-1 min-w-0 bg-transparent border-0 outline-none text-foreground text-xs p-0 focus:border-0 focus:shadow-none"
              placeholder={t("knownHosts.searchPlaceholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="bg-transparent border-0 rounded-lg size-5 inline-flex items-center justify-center text-muted-foreground hover:bg-hover hover:text-foreground"
                title={t("common.clearSearch")}
                onClick={() => setQuery("")}
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
          <span className="text-muted-foreground text-xs ml-auto">
            {t("knownHosts.count", { count: String(filtered.length) })}
          </span>
        </div>
      </div>

      {notice && (
        <div
          className={`mb-3 max-w-240 rounded-lg px-3.5 py-2.5 text-xs border ${notice.ok ? "border-success/35 bg-success/12 text-success" : "border-destructive/40 bg-destructive/12 text-destructive"}`}
        >
          {notice.msg}
        </div>
      )}

      <div className="m-0 text-ui font-bold text-foreground">{t("knownHosts.title")}</div>

      {filtered.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl mb-3.5 flex flex-col items-center justify-center gap-2 w-full min-h-65 py-14 px-6 text-center text-muted-foreground">
          <Icon name="fingerprint" size={28} />
          <div className="font-semibold">{query ? t("knownHosts.noMatchTitle") : t("knownHosts.emptyTitle")}</div>
          <div className="text-muted-foreground">{query ? t("knownHosts.noMatchDesc") : t("knownHosts.emptyDesc")}</div>
          {!query && (
            <div className="flex items-center justify-center gap-2 mt-2">
              <Button size="sm" onClick={handleImport} disabled={importing}>
                <Icon name="download" size={13} /> {t("knownHosts.importSystem")}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setModal({ open: true })}>
                <Icon name="plus" size={13} /> {t("knownHosts.newHost")}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 max-w-240">
          {filtered.map((item) => {
            const isHashed = item.host.startsWith("|1|");
            const addr = isHashed
              ? `${item.host.slice(0, 20)}…${item.host.slice(-10)}`
              : item.port && item.port !== 22
                ? `${item.host}:${item.port}`
                : item.host;
            return (
              <div
                key={item.id}
                className="py-3.5 px-4 bg-elevated border border-border rounded-[14px] transition-colors hover:border-primary"
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, item });
                }}
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0 flex-1 cursor-default">
                    <span className="size-10 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-tunnel-dynamic text-white">
                      <Icon name="fingerprint" size={18} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="font-semibold text-ui leading-snug truncate font-mono"
                          title={isHashed ? `${item.host}\n${t("knownHosts.hashedHint")}` : addr}
                        >
                          {addr}
                        </span>
                        {isHashed && (
                          <span
                            className="text-2xs font-semibold py-px px-1.5 rounded-full bg-warning/16 text-warning shrink-0"
                            title={t("knownHosts.hashedHint")}
                          >
                            {t("knownHosts.hashedBadge")}
                          </span>
                        )}
                        {item.keyType && (
                          <span className="text-2xs font-semibold py-px px-1.75 rounded-full bg-white/8 text-muted-foreground shrink-0 font-mono">
                            {item.keyType}
                          </span>
                        )}
                        {item.source === "system" && (
                          <span className="text-2xs font-semibold py-px px-1.5 rounded-full bg-tunnel-dynamic/16 text-tunnel-dynamic-text shrink-0">
                            {t("knownHosts.sourceSystem")}
                          </span>
                        )}
                      </div>
                      <span className="block text-label text-muted-foreground truncate mt-0.5 font-mono" title={item.fingerprint || item.publicKey}>
                        {item.fingerprint || `${item.publicKey.slice(0, 48)}…`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("knownHosts.copyFingerprint")}
                      onClick={() => copyText(item.id, item.fingerprint || item.publicKey)}
                    >
                      <Icon name="copy" size={14} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("common.edit")}
                      onClick={() => setModal({ open: true, item })}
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
                {copiedId === item.id && (
                  <div className="mt-2">
                    <span className="text-2xs py-px px-1.5 rounded-md bg-primary/18 text-primary">{t("common.copied")}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modal?.open && (
        <KnownHostModal
          initial={modal.item}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {confirm && (
        <ConfirmModal
          title={t("knownHosts.deleteTitle")}
          message={t("knownHosts.deleteConfirm", { host: confirm.host })}
          onClose={() => setConfirm(null)}
          onConfirm={handleDelete}
        />
      )}

      {confirmClear && (
        <ConfirmModal
          title={t("knownHosts.clearTitle")}
          message={t("knownHosts.clearConfirm")}
          onClose={() => setConfirmClear(false)}
          onConfirm={handleClear}
        />
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: t("knownHosts.copyFingerprint"),
              icon: "copy",
              onClick: () => copyText(ctxMenu.item.id, ctxMenu.item.fingerprint || ctxMenu.item.publicKey),
            },
            {
              label: t("knownHosts.copyPublicKey"),
              icon: "copy",
              onClick: () => copyText(ctxMenu.item.id, ctxMenu.item.publicKey),
            },
            {
              label: t("common.edit"),
              icon: "edit",
              onClick: () => setModal({ open: true, item: ctxMenu.item }),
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

function KnownHostModal({
  initial,
  onClose,
  onSave,
}: {
  initial?: KnownHost;
  onClose: () => void;
  onSave: (data: { id?: string; host: string; port: number; publicKey: string }) => void;
}) {
  const { t } = useI18n();
  const [host, setHost] = useState(initial?.host ?? "");
  const [port, setPort] = useState(initial?.port ? String(initial.port) : "22");
  const [publicKey, setPublicKey] = useState(initial?.publicKey ?? "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = Number(port) || 22;
    if (!host.trim() || !publicKey.trim()) return;
    if (!Number.isInteger(p) || p < 1 || p > 65535) return;
    onSave({ id: initial?.id, host: host.trim(), port: p, publicKey: publicKey.trim() });
  };

  return (
    <Dialog open onClose={onClose} ariaLabel={initial ? t("knownHosts.editHost") : t("knownHosts.newHost")} className="max-w-md">
      <form onSubmit={submit} className="flex flex-col min-h-0">
        <DialogHeader>
          <DialogTitle>{initial ? t("knownHosts.editHost") : t("knownHosts.newHost")}</DialogTitle>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3">
          <div className="grid grid-cols-[1.4fr_1fr] gap-2.5">
            <div>
              <Label className="block mb-1">{t("knownHosts.host")}</Label>
              <Input
                autoFocus
                className="font-mono"
                placeholder="example.com"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                required
              />
            </div>
            <div>
              <Label className="block mb-1">{t("knownHosts.port")}</Label>
              <Input
                className="font-mono"
                type="number"
                min={1}
                max={65535}
                placeholder="22"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <Label className="block mb-1">{t("knownHosts.publicKey")}</Label>
            <textarea
              className="font-mono resize-y"
              rows={4}
              placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
              value={publicKey}
              onChange={(e) => setPublicKey(e.target.value)}
              required
            />
            <div className="text-label text-muted-foreground mt-1.5">{t("knownHosts.publicKeyHint")}</div>
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit">
            {t("common.save")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
