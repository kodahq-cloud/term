import { useMemo, useState } from "react";
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "../../../../core/ui";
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
    <div className="flex-1 size-full overflow-y-auto px-8 py-7">
      <div className="flex items-center justify-start gap-5 flex-wrap mb-4.5">
        <div className="flex items-center gap-3 w-full flex-wrap shrink-0">
          <Button onClick={() => setModal({ open: true })}>
            <Icon name="plus" size={14} /> {t("snippets.newSnippet")}
          </Button>
          <div className="inline-flex items-center gap-1.75 h-8.5 px-2.5 min-w-55 rounded-lg border border-border bg-elevated text-muted-foreground">
            <Icon name="search" size={14} />
            <input
              className="flex-1 min-w-0 bg-transparent border-0 outline-none text-foreground text-xs p-0 focus:border-0 focus:shadow-none"
              placeholder={t("snippets.searchPlaceholder")}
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
            {t("snippets.count", { count: String(filtered.length) })}
          </span>
        </div>
      </div>

      {error && (
        <div className="mb-3 py-1.75 px-2.5 rounded-lg bg-destructive/10 border border-destructive/25 text-destructive text-label break-words font-mono">
          {error}
        </div>
      )}

      <div className="m-0 text-ui font-bold text-foreground">{t("snippets.title")}</div>

      {filtered.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl mb-3.5 flex flex-col items-center justify-center gap-2 w-full min-h-65 py-14 px-6 text-center text-muted-foreground">
          <Icon name="braces" size={28} />
          <div className="font-semibold">{query ? t("snippets.noMatchTitle") : t("snippets.emptyTitle")}</div>
          <div className="text-muted-foreground">{query ? t("snippets.noMatchDesc") : t("snippets.emptyDesc")}</div>
          {!query && (
            <div className="flex items-center justify-center gap-2 mt-2">
              <Button size="sm" onClick={() => setModal({ open: true })}>
                <Icon name="plus" size={13} /> {t("snippets.newSnippet")}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2.5 max-w-[1120px]">
          {filtered.map((sn, idx) => {
            const key = snippetKey(sn, idx);
            return (
              <div
                key={key}
                className="py-3 px-3.5 bg-elevated border border-border rounded-[14px] flex items-center justify-between gap-2.5 cursor-pointer transition-colors hover:border-primary"
                onDoubleClick={() => setModal({ open: true, snippet: sn })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, snippet: sn });
                }}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="size-10 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-primary text-white">
                    <Icon name="braces" size={18} />
                  </span>
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-ui leading-snug truncate">{sn.label}</span>
                      {copiedId === key && (
                        <span className="text-2xs py-px px-1.5 rounded-md bg-primary/18 text-primary shrink-0">
                          {t("common.copied")}
                        </span>
                      )}
                    </div>
                    <span className="text-label text-muted-foreground truncate font-mono" title={sn.cmd}>
                      {sn.cmd}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    title={t("snippets.copyCommand")}
                    onClick={() => copyCmd(key, sn.cmd)}
                  >
                    <Icon name="copy" size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title={t("common.edit")}
                    onClick={() => setModal({ open: true, snippet: sn })}
                  >
                    <Icon name="edit" size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="hover:text-destructive hover:bg-destructive/15"
                    title={t("common.delete")}
                    disabled={!sn.id}
                    onClick={() => setConfirm(sn)}
                  >
                    <Icon name="trash" size={14} />
                  </Button>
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
    <Dialog open onClose={onClose} ariaLabel={initial ? t("snippets.editSnippet") : t("snippets.newSnippet")} className="max-w-md">
      <form onSubmit={submit} className="flex flex-col min-h-0">
        <DialogHeader>
          <DialogTitle>{initial ? t("snippets.editSnippet") : t("snippets.newSnippet")}</DialogTitle>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3">
          <div>
            <Label className="block mb-1">{t("snippets.label")}</Label>
            <Input
              autoFocus
              placeholder={t("snippets.labelPlaceholder")}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              required
            />
          </div>

          <div>
            <Label className="block mb-1">{t("snippets.command")}</Label>
            <textarea
              className="font-mono resize-y"
              rows={4}
              placeholder={t("snippets.commandPlaceholder")}
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              required
            />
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
