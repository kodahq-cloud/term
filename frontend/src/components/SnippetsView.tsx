import { useMemo, useState } from "react";
import { deleteSnippet, insertSnippet, updateSnippet } from "../db";
import { useI18n } from "../i18n";
import type { Snippet } from "../types";
import { ContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";
import { ConfirmModal } from "./Modals";

interface Props {
  snippets: Snippet[];
  onReload: () => Promise<void>;
}

export default function SnippetsView({ snippets, onReload }: Props) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<{ open: boolean; snippet?: Snippet } | null>(null);
  const [confirm, setConfirm] = useState<Snippet | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; snippet: Snippet } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return snippets;
    return snippets.filter(
      (s) => s.label.toLowerCase().includes(q) || s.cmd.toLowerCase().includes(q),
    );
  }, [snippets, query]);

  const snippetKey = (s: Snippet, idx: number) => (s.id ? String(s.id) : `${s.label}-${idx}`);

  const copyCmd = (key: string, cmd: string) => {
    navigator.clipboard.writeText(cmd).catch(() => {});
    setCopiedId(key);
    window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 1400);
  };

  const handleSave = async (data: { id?: number; label: string; cmd: string }) => {
    setError("");
    try {
      if (data.id && data.id > 0) {
        await updateSnippet({ id: data.id, label: data.label, cmd: data.cmd });
      } else {
        await insertSnippet({ label: data.label, cmd: data.cmd });
      }
      await onReload();
      setModal(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDelete = async () => {
    if (!confirm || !confirm.id) {
      setConfirm(null);
      return;
    }
    setError("");
    try {
      await deleteSnippet(confirm.id);
      await onReload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setConfirm(null);
  };

  return (
    <div className="keychain-page">
      <div className="kc-header">
        <div className="kc-header-actions" style={{ alignItems: "center", gap: 12, width: "100%", flexWrap: "wrap" }}>
          <button className="btn primary" onClick={() => setModal({ open: true })}>
            <Icon name="plus" size={14} /> {t("snippets.newSnippet")}
          </button>
          <div className="sn-search">
            <Icon name="search" size={14} />
            <input
              placeholder={t("snippets.searchPlaceholder")}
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
            {t("snippets.count", { count: String(filtered.length) })}
          </span>
        </div>
      </div>

      {error && <div className="pf-error-box mono" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="kc-section-title">{t("snippets.title")}</div>

      {filtered.length === 0 ? (
        <div className="card kc-empty">
          <Icon name="braces" size={28} />
          <div className="strong">{query ? t("snippets.noMatchTitle") : t("snippets.emptyTitle")}</div>
          <div className="muted">{query ? t("snippets.noMatchDesc") : t("snippets.emptyDesc")}</div>
          {!query && (
            <div className="explorer-empty-actions" style={{ marginTop: 8 }}>
              <button className="btn primary sm" onClick={() => setModal({ open: true })}>
                <Icon name="plus" size={13} /> {t("snippets.newSnippet")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="sn-grid">
          {filtered.map((sn, idx) => {
            const key = snippetKey(sn, idx);
            return (
              <div
                key={key}
                className="card sn-card"
                onDoubleClick={() => setModal({ open: true, snippet: sn })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, snippet: sn });
                }}
              >
                <div className="sn-card-left">
                  <span className="kc-icon sn-icon">
                    <Icon name="braces" size={18} />
                  </span>
                  <div className="sn-card-meta">
                    <div className="sn-name-row">
                      <span className="strong kc-name">{sn.label}</span>
                      {copiedId === key && (
                        <span className="pf-copied-tag">{t("common.copied")}</span>
                      )}
                    </div>
                    <span className="sn-cmd mono" title={sn.cmd}>
                      {sn.cmd}
                    </span>
                  </div>
                </div>
                <div className="sn-card-actions">
                  <button
                    className="icon-btn"
                    title={t("snippets.copyCommand")}
                    onClick={() => copyCmd(key, sn.cmd)}
                  >
                    <Icon name="copy" size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    title={t("common.edit")}
                    onClick={() => setModal({ open: true, snippet: sn })}
                  >
                    <Icon name="edit" size={14} />
                  </button>
                  <button
                    className="icon-btn danger"
                    title={t("common.delete")}
                    disabled={!sn.id}
                    onClick={() => setConfirm(sn)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal?.open && (
        <SnippetModal
          initial={modal.snippet}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {confirm && (
        <ConfirmModal
          title={t("snippets.deleteTitle")}
          message={t("snippets.deleteConfirm", { name: confirm.label })}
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
              label: t("snippets.copyCommand"),
              icon: "copy",
              onClick: () => copyCmd(String(ctxMenu.snippet.id ?? ctxMenu.snippet.label), ctxMenu.snippet.cmd),
            },
            {
              label: t("common.edit"),
              icon: "edit",
              onClick: () => setModal({ open: true, snippet: ctxMenu.snippet }),
            },
            {
              label: t("common.delete"),
              icon: "trash",
              danger: true,
              disabled: !ctxMenu.snippet.id,
              separatorBefore: true,
              onClick: () => setConfirm(ctxMenu.snippet),
            },
          ]}
        />
      )}
    </div>
  );
}

function SnippetModal({
  initial,
  onClose,
  onSave,
}: {
  initial?: Snippet;
  onClose: () => void;
  onSave: (data: { id?: number; label: string; cmd: string }) => void;
}) {
  const { t } = useI18n();
  const [label, setLabel] = useState(initial?.label ?? "");
  const [cmd, setCmd] = useState(initial?.cmd ?? "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !cmd.trim()) return;
    onSave({ id: initial?.id, label: label.trim(), cmd: cmd.trim() });
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal pf-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{initial ? t("snippets.editSnippet") : t("snippets.newSnippet")}</h2>

        <div className="field">
          <label>{t("snippets.label")}</label>
          <input
            autoFocus
            placeholder={t("snippets.labelPlaceholder")}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label>{t("snippets.command")}</label>
          <textarea
            className="mono"
            rows={4}
            placeholder={t("snippets.commandPlaceholder")}
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            required
            style={{ resize: "vertical" }}
          />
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
