import { useCallback, useEffect, useMemo, useState } from "react";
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
    <div className="keychain-page">
      <div className="kc-header">
        <div className="kc-header-actions" style={{ alignItems: "center", gap: 12 }}>
          <button
            className="btn primary"
            onClick={() => setModal({ open: true })}
          >
            <Icon name="plus" size={14} /> {t("pf.newRule")}
          </button>
          {activeCount > 0 && (
            <span className="pf-active-pill">
              <span className="pf-dot active" />
              {t("pf.activeCount", { count: String(activeCount) })}
            </span>
          )}
        </div>
      </div>

      {rules.length === 0 ? (
        <div className="card kc-empty">
          <Icon name="portfwd" size={28} />
          <div className="strong">{t("pf.emptyTitle")}</div>
          <div className="muted">{t("pf.emptyDesc")}</div>
          <div className="explorer-empty-actions" style={{ marginTop: 8 }}>
            <button className="btn primary sm" onClick={() => setModal({ open: true })}>
              <Icon name="plus" size={13} /> {t("pf.newRule")}
            </button>
          </div>
        </div>
      ) : (
        <div className="pf-grid">
          {rules.map((rule) => {
            const st = statuses[rule.id] ?? { id: rule.id, status: "idle" as const };
            const isRunning = st.status === "active";
            const isConnecting = st.status === "connecting";
            const isError = st.status === "error";
            const host = hostMap.get(rule.hostId);
            const mapping = formatMapping(rule);

            return (
              <div
                key={rule.id}
                className={`card pf-card ${isRunning ? "running" : ""} ${isError ? "has-error" : ""}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ x: e.clientX, y: e.clientY, rule });
                }}
              >
                <div className="pf-card-head">
                  <div className="kc-card-title" style={{ cursor: "default" }}>
                    <span className={`kc-icon pf-icon ${rule.kind}`}>
                      <Icon name="portfwd" size={18} />
                    </span>
                    <div className="kc-card-meta">
                      <div className="pf-title-row">
                        <span className="strong kc-name">{rule.name}</span>
                        <span className="pf-kind-badge mono">
                          {t(`pf.kind.${rule.kind}`)} {KIND_FLAG[rule.kind]}
                        </span>
                      </div>
                      <span className="kc-badge mono">{mapping}</span>
                    </div>
                  </div>
                  <div className="pf-card-actions">
                    <button
                      className={`btn sm ${isRunning || isConnecting ? "pf-btn-stop" : "primary"}`}
                      onClick={() => toggleRule(rule)}
                      disabled={!host && !isRunning && !isConnecting}
                      title={isRunning || isConnecting ? t("pf.stop") : t("pf.start")}
                    >
                      <Icon name={isRunning || isConnecting ? "stop" : "play"} size={12} />
                      {isRunning || isConnecting ? t("pf.stop") : t("pf.start")}
                    </button>
                    <button
                      className="icon-btn"
                      title={t("pf.copyAddress")}
                      onClick={() => copyAddress(rule)}
                    >
                      <Icon name="copy" size={14} />
                    </button>
                    <button
                      className="icon-btn"
                      title={t("common.edit")}
                      onClick={() => setModal({ open: true, rule })}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                    <button
                      className="icon-btn danger"
                      title={t("common.delete")}
                      onClick={() => setConfirm(rule)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>

                <div className="pf-card-foot">
                  <div className="pf-host-info">
                    <Icon name="server" size={12} />
                    <span>
                      {host ? `${host.name} (${host.user || "root"}@${host.host})` : t("pf.hostMissing")}
                    </span>
                    {rule.kind === "dynamic" && (
                      <span className="pf-sub-tag">{t("pf.socks5")}</span>
                    )}
                    {copiedId === rule.id && (
                      <span className="pf-copied-tag">{t("common.copied")}</span>
                    )}
                  </div>
                  <div className={`pf-status ${st.status}`}>
                    <span className={`pf-dot ${st.status}`} />
                    <span>{t(`pf.status.${st.status}`)}</span>
                  </div>
                </div>

                {isError && st.error && (
                  <div className="pf-error-box mono">{st.error}</div>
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
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal pf-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{initial ? t("pf.editRule") : t("pf.newRule")}</h2>

        <div className="field">
          <label>{t("pf.type")}</label>
          <div className="kc-seg">
            {(["local", "remote", "dynamic"] as PortForwardKind[]).map((k) => (
              <button
                key={k}
                type="button"
                className={`kc-seg-btn ${kind === k ? "active" : ""}`}
                onClick={() => setKind(k)}
              >
                {t(`pf.kind.${k}`)} {KIND_FLAG[k]}
              </button>
            ))}
          </div>
          <div className="kc-hint">{t(`pf.kindDesc.${kind}`)}</div>
        </div>

        <div className="field">
          <label>{t("pf.label")}</label>
          <input
            autoFocus
            placeholder={t("pf.labelPlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label>{t("pf.host")}</label>
          <select value={hostId} onChange={(e) => setHostId(e.target.value)} required>
            <option value="">{t("pf.selectHost")}</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} ({h.user || "root"}@{h.host}:{h.port || 22})
              </option>
            ))}
          </select>
          {hosts.length === 0 && <div className="kc-hint">{t("pf.noHostsHint")}</div>}
        </div>

        <div className="pf-form-row">
          <div className="field">
            <label>{t("pf.bindAddress")}</label>
            <input
              className="mono"
              placeholder="127.0.0.1"
              value={bindAddress}
              onChange={(e) => setBindAddress(e.target.value)}
            />
          </div>
          {kind === "remote" ? (
            <div className="field">
              <label>{t("pf.remotePort")}</label>
              <input
                className="mono"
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
            <div className="field">
              <label>{t("pf.localPort")}</label>
              <input
                className="mono"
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
          <div className="pf-form-row">
            <div className="field">
              <label>{kind === "remote" ? t("pf.targetHost") : t("pf.remoteHost")}</label>
              <input
                className="mono"
                placeholder="127.0.0.1"
                value={remoteHost}
                onChange={(e) => setRemoteHost(e.target.value)}
              />
            </div>
            {kind === "remote" ? (
              <div className="field">
                <label>{t("pf.localPort")}</label>
                <input
                  className="mono"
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
              <div className="field">
                <label>{t("pf.remotePort")}</label>
                <input
                  className="mono"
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

        <div className="footer">
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={hosts.length === 0}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
