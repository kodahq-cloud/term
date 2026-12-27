import { useCallback, useEffect, useMemo, useState } from "react";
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
    <div className="keychain-page">
      <div className="kc-header">
        <div className="kc-header-actions" style={{ alignItems: "center", gap: 10, width: "100%", flexWrap: "wrap" }}>
          <button className="btn primary" onClick={() => setModal({ open: true })}>
            <Icon name="plus" size={14} /> {t("knownHosts.newHost")}
          </button>
          <button className="btn" onClick={handleImport} disabled={importing}>
            <Icon name="download" size={14} />
            {importing ? t("knownHosts.importing") : t("knownHosts.importSystem")}
          </button>
          {items.length > 0 && (
            <button className="btn" onClick={() => setConfirmClear(true)}>
              <Icon name="trash" size={14} /> {t("knownHosts.clearAll")}
            </button>
          )}
          <div className="sn-search">
            <Icon name="search" size={14} />
            <input
              placeholder={t("knownHosts.searchPlaceholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="icon-btn"
                title={t("common.clearSearch")}
                onClick={() => setQuery("")}
                style={{ width: 20, height: 20 }}
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
          <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>
            {t("knownHosts.count", { count: String(filtered.length) })}
          </span>
        </div>
      </div>

      {notice && (
        <div
          className={notice.ok ? "ws-notice ws-notice-ok" : "ws-notice ws-notice-err"}
          style={{ marginBottom: 12, maxWidth: 960 }}
        >
          {notice.msg}
        </div>
      )}

      <div className="kc-section-title">{t("knownHosts.title")}</div>

      {filtered.length === 0 ? (
        <div className="card kc-empty">
          <Icon name="fingerprint" size={28} />
          <div className="strong">{query ? t("knownHosts.noMatchTitle") : t("knownHosts.emptyTitle")}</div>
          <div className="muted">{query ? t("knownHosts.noMatchDesc") : t("knownHosts.emptyDesc")}</div>
          {!query && (
            <div className="explorer-empty-actions" style={{ marginTop: 8 }}>
              <button className="btn primary sm" onClick={handleImport} disabled={importing}>
                <Icon name="download" size={13} /> {t("knownHosts.importSystem")}
              </button>
              <button className="btn sm" onClick={() => setModal({ open: true })}>
                <Icon name="plus" size={13} /> {t("knownHosts.newHost")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="pf-grid">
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
                className="card pf-card"
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, item });
                }}
              >
                <div className="pf-card-head">
                  <div className="kc-card-title" style={{ cursor: "default" }}>
                    <span className="kc-icon kh-icon">
                      <Icon name="fingerprint" size={18} />
                    </span>
                    <div className="kc-card-meta">
                      <div className="pf-title-row">
                        <span
                          className="strong kc-name mono"
                          title={isHashed ? `${item.host}\n${t("knownHosts.hashedHint")}` : addr}
                        >
                          {addr}
                        </span>
                        {isHashed && (
                          <span className="kh-hashed-badge" title={t("knownHosts.hashedHint")}>
                            {t("knownHosts.hashedBadge")}
                          </span>
                        )}
                        {item.keyType && <span className="pf-kind-badge mono">{item.keyType}</span>}
                        {item.source === "system" && (
                          <span className="kh-source-badge">{t("knownHosts.sourceSystem")}</span>
                        )}
                      </div>
                      <span className="kc-badge mono" title={item.fingerprint || item.publicKey}>
                        {item.fingerprint || `${item.publicKey.slice(0, 48)}…`}
                      </span>
                    </div>
                  </div>
                  <div className="pf-card-actions">
                    <button
                      className="icon-btn"
                      title={t("knownHosts.copyFingerprint")}
                      onClick={() => copyText(item.id, item.fingerprint || item.publicKey)}
                    >
                      <Icon name="copy" size={14} />
                    </button>
                    <button
                      className="icon-btn"
                      title={t("common.edit")}
                      onClick={() => setModal({ open: true, item })}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                    <button
                      className="icon-btn danger"
                      title={t("common.delete")}
                      onClick={() => setConfirm(item)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>
                {copiedId === item.id && (
                  <div style={{ marginTop: 8 }}>
                    <span className="pf-copied-tag">{t("common.copied")}</span>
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
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal pf-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{initial ? t("knownHosts.editHost") : t("knownHosts.newHost")}</h2>

        <div className="pf-form-row">
          <div className="field">
            <label>{t("knownHosts.host")}</label>
            <input
              autoFocus
              className="mono"
              placeholder="example.com"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label>{t("knownHosts.port")}</label>
            <input
              className="mono"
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

        <div className="field">
          <label>{t("knownHosts.publicKey")}</label>
          <textarea
            className="mono"
            rows={4}
            placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
            value={publicKey}
            onChange={(e) => setPublicKey(e.target.value)}
            required
            style={{ resize: "vertical" }}
          />
          <div className="kc-hint">{t("knownHosts.publicKeyHint")}</div>
        </div>

        <div className="footer">
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn primary">
            {t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
