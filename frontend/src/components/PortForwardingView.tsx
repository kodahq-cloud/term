import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "../../../../core/ui";
import {
  deletePortForward,
  insertPortForward,
  listHosts,
  listPortForwards,
  listPortForwardStatuses,
  startPortForward,
  stopPortForward,
  updatePortForward,
} from "../db";
import { useI18n } from "../i18n";
import { eventsOn } from "../lib/wails";
import { Host, PortForward, PortForwardKind, PortForwardStatus, uid } from "../types";
import { ContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";
import { ConfirmModal } from "./Modals";

interface Props {
  workspaceId: string;
  isActive: boolean;
}

const KIND_FLAG: Record<PortForwardKind, string> = {
  local: "-L",
  remote: "-R",
  dynamic: "-D",
};

function formatMapping(pf: PortForward): string {
  const bind = pf.bindAddress || "127.0.0.1";
  const remote = pf.remoteHost || "127.0.0.1";
  if (pf.kind === "dynamic") {
    return `${bind}:${pf.localPort}`;
  }
  if (pf.kind === "remote") {
    return `${bind}:${pf.remotePort} → ${remote}:${pf.localPort}`;
  }
  return `${bind}:${pf.localPort} → ${remote}:${pf.remotePort}`;
}

export default function PortForwardingView({ workspaceId, isActive }: Props) {
  const { t } = useI18n();
  const [rules, setRules] = useState<PortForward[]>([]);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [statuses, setStatuses] = useState<Record<string, PortForwardStatus>>({});
  const [modal, setModal] = useState<{ open: boolean; rule?: PortForward } | null>(null);
  const [confirm, setConfirm] = useState<PortForward | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; rule: PortForward } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [ruleList, hostList, statusMap] = await Promise.all([
      listPortForwards(workspaceId),
      listHosts(workspaceId),
      listPortForwardStatuses().catch(() => ({})),
    ]);
    setRules(ruleList);
    setHosts(hostList);
    setStatuses(statusMap);
  }, [workspaceId]);

  useEffect(() => {
    reload().catch(console.error);
  }, [reload]);

  useEffect(() => {
    if (isActive) {
      listHosts(workspaceId).then(setHosts).catch(console.error);
      listPortForwardStatuses().then(setStatuses).catch(() => {});
    }
  }, [isActive, workspaceId]);

  useEffect(() => {
    return eventsOn<PortForwardStatus>("portfwd-status", (payload) => {
      if (!payload?.id) return;
      setStatuses((prev) => ({ ...prev, [payload.id]: payload }));
    });
  }, []);

  const hostMap = useMemo(() => new Map(hosts.map((h) => [h.id, h])), [hosts]);

  const activeCount = useMemo(
    () => rules.filter((r) => statuses[r.id]?.status === "active").length,
    [rules, statuses],
  );

  const handleSave = async (rule: PortForward) => {
    try {
      const exists = rules.some((r) => r.id === rule.id);
      if (exists) {
        const prevStatus = statuses[rule.id]?.status;
        if (prevStatus === "active" || prevStatus === "connecting") {
          await stopPortForward(rule.id).catch(() => {});
        }
        await updatePortForward(rule);
      } else {
        await insertPortForward(rule);
      }
      await reload();
    } catch (e) {
      console.error(e);
    }
    setModal(null);
  };

  const handleDelete = async () => {
    if (!confirm) return;
    try {
      await stopPortForward(confirm.id).catch(() => {});
      await deletePortForward(confirm.id);
      await reload();
    } catch (e) {
      console.error(e);
    }
    setConfirm(null);
  };

  const toggleRule = async (rule: PortForward) => {
    const cur = statuses[rule.id]?.status ?? "idle";
    try {
      if (cur === "active" || cur === "connecting") {
        await stopPortForward(rule.id);
      } else {
        await startPortForward(rule.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatuses((prev) => ({ ...prev, [rule.id]: { id: rule.id, status: "error", error: msg } }));
    }
  };

  const copyAddress = (rule: PortForward) => {
    const addr = `${rule.bindAddress || "127.0.0.1"}:${rule.kind === "remote" ? rule.remotePort : rule.localPort}`;
    navigator.clipboard.writeText(addr).catch(() => {});
    setCopiedId(rule.id);
    window.setTimeout(() => setCopiedId((cur) => (cur === rule.id ? null : cur)), 1400);
  };

  return (
    <div className="flex-1 size-full overflow-y-auto px-8 py-7">
      <div className="flex items-center justify-start gap-5 flex-wrap mb-4.5">
        <div className="flex items-center gap-3 shrink-0">
          <Button onClick={() => setModal({ open: true })}>
            <Icon name="plus" size={14} /> {t("pf.newRule")}
          </Button>
          {activeCount > 0 && (
            <span className="inline-flex items-center gap-1.75 text-xs font-semibold text-success bg-success/12 border border-success/28 py-1 px-2.5 rounded-full">
              <span className="size-2 rounded-full bg-success shadow-[0_0_0_3px_rgba(16,185,129,0.18)] inline-block" />
              {t("pf.activeCount", { count: String(activeCount) })}
            </span>
          )}
        </div>
      </div>

      {rules.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl mb-3.5 flex flex-col items-center justify-center gap-2 w-full min-h-65 py-14 px-6 text-center text-muted-foreground">
          <Icon name="portfwd" size={28} />
          <div className="font-semibold">{t("pf.emptyTitle")}</div>
          <div className="text-muted-foreground">{t("pf.emptyDesc")}</div>
          <div className="flex items-center justify-center gap-2 mt-2">
            <Button size="sm" onClick={() => setModal({ open: true })}>
              <Icon name="plus" size={13} /> {t("pf.newRule")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 max-w-240">
          {rules.map((rule) => {
            const st = statuses[rule.id] ?? { id: rule.id, status: "idle" as const };
            const isRunning = st.status === "active";
            const isConnecting = st.status === "connecting";
            const isError = st.status === "error";
            const host = hostMap.get(rule.hostId);
            const mapping = formatMapping(rule);
            const iconBg =
              rule.kind === "remote" ? "bg-tunnel-remote" : rule.kind === "dynamic" ? "bg-tunnel-dynamic" : "bg-primary";
            const statusTextColor =
              st.status === "active"
                ? "text-success"
                : st.status === "connecting"
                  ? "text-warning"
                  : st.status === "error"
                    ? "text-destructive"
                    : "text-muted-foreground";
            const dotColor =
              st.status === "active"
                ? "bg-success shadow-[0_0_0_3px_rgba(16,185,129,0.18)]"
                : st.status === "connecting"
                  ? "bg-warning"
                  : st.status === "error"
                    ? "bg-destructive"
                    : "bg-muted-foreground";

            return (
              <div
                key={rule.id}
                className={`py-3.5 px-4 bg-elevated border rounded-[14px] transition-colors hover:border-primary ${
                  isRunning ? "border-success/45" : isError ? "border-destructive/45" : "border-border"
                }`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, rule });
                }}
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0 flex-1 cursor-default">
                    <span className={`size-10 rounded-[10px] inline-flex items-center justify-center shrink-0 text-white ${iconBg}`}>
                      <Icon name="portfwd" size={18} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-ui leading-snug truncate">{rule.name}</span>
                        <span className="text-2xs font-semibold py-px px-1.75 rounded-full bg-white/8 text-muted-foreground shrink-0 font-mono">
                          {t(`pf.kind.${rule.kind}`)} {KIND_FLAG[rule.kind]}
                        </span>
                      </div>
                      <span className="block text-label text-muted-foreground truncate mt-0.5 font-mono">{mapping}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant={isRunning || isConnecting ? "secondary" : "default"}
                      className={
                        isRunning || isConnecting
                          ? "bg-destructive/15 border-destructive/35 text-destructive hover:bg-destructive/25"
                          : undefined
                      }
                      onClick={() => toggleRule(rule)}
                      disabled={!host && !isRunning && !isConnecting}
                      title={isRunning || isConnecting ? t("pf.stop") : t("pf.start")}
                    >
                      <Icon name={isRunning || isConnecting ? "stop" : "play"} size={12} />
                      {isRunning || isConnecting ? t("pf.stop") : t("pf.start")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("pf.copyAddress")}
                      onClick={() => copyAddress(rule)}
                    >
                      <Icon name="copy" size={14} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t("common.edit")}
                      onClick={() => setModal({ open: true, rule })}
                    >
                      <Icon name="edit" size={14} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hover:text-destructive hover:bg-destructive/15"
                      title={t("common.delete")}
                      onClick={() => setConfirm(rule)}
                    >
                      <Icon name="trash" size={14} />
                    </Button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 mt-3 pt-2.5 border-t border-border text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <Icon name="server" size={12} />
                    <span>
                      {host ? `${host.name} (${host.user || "root"}@${host.host})` : t("pf.hostMissing")}
                    </span>
                    {rule.kind === "dynamic" && (
                      <span className="text-2xs py-px px-1.5 rounded-md bg-tunnel-dynamic/16 text-tunnel-dynamic-text">
                        {t("pf.socks5")}
                      </span>
                    )}
                    {copiedId === rule.id && (
                      <span className="text-2xs py-px px-1.5 rounded-md bg-primary/18 text-primary">
                        {t("common.copied")}
                      </span>
                    )}
                  </div>
                  <div className={`inline-flex items-center gap-1.5 text-label font-semibold shrink-0 ${statusTextColor}`}>
                    <span className={`size-2 rounded-full inline-block ${dotColor}`} />
                    <span>{t(`pf.status.${st.status}`)}</span>
                  </div>
                </div>

                {isError && st.error && (
                  <div className="mt-2.5 py-1.75 px-2.5 rounded-lg bg-destructive/10 border border-destructive/25 text-destructive text-label break-words font-mono">
                    {st.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modal?.open && (
        <RuleModal
          workspaceId={workspaceId}
          hosts={hosts}
          initial={modal.rule}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {confirm && (
        <ConfirmModal
          title={t("pf.deleteTitle")}
          message={t("pf.deleteConfirm", { name: confirm.name })}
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
              label:
                statuses[ctxMenu.rule.id]?.status === "active" ||
                statuses[ctxMenu.rule.id]?.status === "connecting"
                  ? t("pf.stop")
                  : t("pf.start"),
              icon:
                statuses[ctxMenu.rule.id]?.status === "active" ||
                statuses[ctxMenu.rule.id]?.status === "connecting"
                  ? "stop"
                  : "play",
              onClick: () => {
                void toggleRule(ctxMenu.rule);
              },
            },
            {
              label: t("pf.copyAddress"),
              icon: "copy",
              onClick: () => copyAddress(ctxMenu.rule),
            },
            {
              label: t("common.edit"),
              icon: "edit",
              onClick: () => setModal({ open: true, rule: ctxMenu.rule }),
            },
            {
              label: t("common.delete"),
              icon: "trash",
              danger: true,
              separatorBefore: true,
              onClick: () => setConfirm(ctxMenu.rule),
            },
          ]}
        />
      )}
    </div>
  );
}

function RuleModal({
  workspaceId,
  hosts,
  initial,
  onClose,
  onSave,
}: {
  workspaceId: string;
  hosts: Host[];
  initial?: PortForward;
  onClose: () => void;
  onSave: (rule: PortForward) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<PortForwardKind>(initial?.kind ?? "local");
  const [hostId, setHostId] = useState(initial?.hostId ?? hosts[0]?.id ?? "");
  const [bindAddress, setBindAddress] = useState(initial?.bindAddress ?? "127.0.0.1");
  const [localPort, setLocalPort] = useState(initial?.localPort ? String(initial.localPort) : "");
  const [remoteHost, setRemoteHost] = useState(initial?.remoteHost ?? "127.0.0.1");
  const [remotePort, setRemotePort] = useState(initial?.remotePort ? String(initial.remotePort) : "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const lp = Number(localPort);
    const rp = kind === "dynamic" ? 0 : Number(remotePort);
    if (!name.trim() || !hostId) return;
    if (!Number.isInteger(lp) || lp < 1 || lp > 65535) return;
    if (kind !== "dynamic" && (!Number.isInteger(rp) || rp < 1 || rp > 65535)) return;

    onSave({
      id: initial?.id ?? uid(),
      workspaceId: initial?.workspaceId ?? workspaceId,
      name: name.trim(),
      kind,
      hostId,
      bindAddress: bindAddress.trim() || "127.0.0.1",
      localPort: lp,
      remoteHost: remoteHost.trim() || "127.0.0.1",
      remotePort: rp,
    });
  };

  return (
    <Dialog open onClose={onClose} ariaLabel={initial ? t("pf.editRule") : t("pf.newRule")} className="max-w-md">
      <form onSubmit={submit} className="flex flex-col min-h-0">
        <DialogHeader>
          <DialogTitle>{initial ? t("pf.editRule") : t("pf.newRule")}</DialogTitle>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3">
          <div>
            <Label className="block mb-1">{t("pf.type")}</Label>
            <div className="grid grid-cols-3 border border-border rounded-lg overflow-hidden bg-surface">
              {(["local", "remote", "dynamic"] as PortForwardKind[]).map((k, idx) => (
                <button
                  key={k}
                  type="button"
                  className={`border-0 py-2 px-1.5 text-xs font-semibold ${
                    idx < 2 ? "border-r border-border" : ""
                  } ${
                    kind === k
                      ? "bg-primary text-white"
                      : "bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setKind(k)}
                >
                  {t(`pf.kind.${k}`)} {KIND_FLAG[k]}
                </button>
              ))}
            </div>
            <div className="text-label text-muted-foreground mt-1.5">{t(`pf.kindDesc.${kind}`)}</div>
          </div>

          <div>
            <Label className="block mb-1">{t("pf.label")}</Label>
            <Input
              autoFocus
              placeholder={t("pf.labelPlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div>
            <Label className="block mb-1">{t("pf.host")}</Label>
            <select value={hostId} onChange={(e) => setHostId(e.target.value)} required>
              <option value="">{t("pf.selectHost")}</option>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.user || "root"}@{h.host}:{h.port || 22})
                </option>
              ))}
            </select>
            {hosts.length === 0 && <div className="text-label text-muted-foreground mt-1.5">{t("pf.noHostsHint")}</div>}
          </div>

          <div className="grid grid-cols-[1.4fr_1fr] gap-2.5">
            <div>
              <Label className="block mb-1">{t("pf.bindAddress")}</Label>
              <Input
                className="font-mono"
                placeholder="127.0.0.1"
                value={bindAddress}
                onChange={(e) => setBindAddress(e.target.value)}
              />
            </div>
            {kind === "remote" ? (
              <div>
                <Label className="block mb-1">{t("pf.remotePort")}</Label>
                <Input
                  className="font-mono"
                  type="number"
                  min={1}
                  max={65535}
                  placeholder="8080"
                  value={remotePort}
                  onChange={(e) => setRemotePort(e.target.value)}
                  required
                />
              </div>
            ) : (
              <div>
                <Label className="block mb-1">{t("pf.localPort")}</Label>
                <Input
                  className="font-mono"
                  type="number"
                  min={1}
                  max={65535}
                  placeholder={kind === "dynamic" ? "1080" : "5432"}
                  value={localPort}
                  onChange={(e) => setLocalPort(e.target.value)}
                  required
                />
              </div>
            )}
          </div>

          {kind !== "dynamic" && (
            <div className="grid grid-cols-[1.4fr_1fr] gap-2.5">
              <div>
                <Label className="block mb-1">{kind === "remote" ? t("pf.targetHost") : t("pf.remoteHost")}</Label>
                <Input
                  className="font-mono"
                  placeholder="127.0.0.1"
                  value={remoteHost}
                  onChange={(e) => setRemoteHost(e.target.value)}
                />
              </div>
              {kind === "remote" ? (
                <div>
                  <Label className="block mb-1">{t("pf.localPort")}</Label>
                  <Input
                    className="font-mono"
                    type="number"
                    min={1}
                    max={65535}
                    placeholder="3000"
                    value={localPort}
                    onChange={(e) => setLocalPort(e.target.value)}
                    required
                  />
                </div>
              ) : (
                <div>
                  <Label className="block mb-1">{t("pf.remotePort")}</Label>
                  <Input
                    className="font-mono"
                    type="number"
                    min={1}
                    max={65535}
                    placeholder="5432"
                    value={remotePort}
                    onChange={(e) => setRemotePort(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={hosts.length === 0}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
