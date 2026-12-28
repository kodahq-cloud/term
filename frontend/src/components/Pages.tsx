import { useCallback, useEffect, useState } from "react";
import { cancelInvoice, checkPaymentStatus, listInvoices, type InvoiceItem } from "../billing";
import { deleteWorkspaceLocal } from "../db";
import {
  acceptInvitation,
  deleteCloudWorkspace,
  getTeams,
  inviteMember,
  isProActive,
  leaveCloudWorkspace,
  listInvitations,
  pullWorkspace,
  pushWorkspace,
  rejectInvitation,
  removeMember,
  resendInvitation,
  revokeInvitation,
  syncWorkspaces,
} from "../sync";
import type { Session, TeamMember, Workspace, WorkspaceInvitation, WorkspaceTeams } from "../types";
import { openDownloadURL } from "../update";
import { useI18n } from "../i18n";
import { Icon, type IconName } from "./Icon";

function formatRoleLabel(role?: string): string {
  const r = (role || "member").toLowerCase();
  return r.charAt(0).toUpperCase() + r.slice(1);
}

function formatExpiry(expiresAtUnix?: number, isExpired?: boolean): { isExpired: boolean; text: string } | null {
  if (!expiresAtUnix) return null;
  const now = Math.floor(Date.now() / 1000);
  const diffSec = expiresAtUnix - now;
  if (isExpired || diffSec <= 0) {
    return { isExpired: true, text: "Expired" };
  }
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hours > 0) {
    return { isExpired: false, text: `Expires in ${hours}h${mins > 0 ? ` ${mins}m` : ""}` };
  }
  return { isExpired: false, text: `Expires in ${mins}m` };
}

export function WorkspacePage({
  workspace,
  workspaceCount = 1,
  session,
  onRename,
  onRefreshWorkspaces,
  onSelectWorkspace,
  onWorkspaceRemoved,
  onOpenUpgrade,
}: {
  workspace?: Workspace;
  workspaceCount?: number;
  session: Session;
  onRename: (name: string) => void;
  onRefreshWorkspaces: () => Promise<Workspace[]>;
  onSelectWorkspace: (id: string) => void;
  onWorkspaceRemoved?: () => Promise<void>;
  onOpenUpgrade?: () => void;
}) {
  const { t } = useI18n();
  const pro = isProActive(session.user);
  const isSynced = !!workspace?.isSynced;
  const workspaceRole = (workspace?.role || "owner").toLowerCase();
  const isOwner = workspaceRole === "owner";
  const canManageMembers = isOwner || workspaceRole === "admin";

  const [teams, setTeams] = useState<WorkspaceTeams | null>(null);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  // Invite modal state
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteError, setInviteError] = useState("");
  const [inviteSuccess, setInviteSuccess] = useState("");

  // Rename modal state
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [renameDraft, setRenameDraft] = useState(workspace?.name ?? "");

  // Action confirm modal state
  const [actionModal, setActionModal] = useState<
    | { type: "delete" }
    | { type: "leave" }
    | { type: "remove_member"; member: TeamMember }
    | null
  >(null);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    setRenameDraft(workspace?.name ?? "");
  }, [workspace?.name]);

  const loadCloudData = useCallback(async () => {
    if (!pro && !isSynced) {
      setTeams(null);
      setInvitations([]);
      return;
    }
    setLoading(true);
    try {
      if (pro) {
        try {
          const invs = await listInvitations();
          setInvitations(invs);
        } catch {
          // ignore if offline
        }
      }
      if (workspace?.isSynced) {
        const t = await getTeams(workspace.id);
        setTeams(t);
      } else {
        setTeams(null);
      }
    } catch {
      setTeams(null);
    } finally {
      setLoading(false);
    }
  }, [pro, isSynced, workspace?.id, workspace?.isSynced]);

  useEffect(() => {
    void loadCloudData();
  }, [loadCloudData]);

  const showNotice = (msg: string, isErr = false) => {
    if (isErr) {
      setErrorMsg(msg);
      setStatusMsg("");
    } else {
      setStatusMsg(msg);
      setErrorMsg("");
    }
  };

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setErrorMsg("");
    setStatusMsg("");
    try {
      await fn();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  // Fallback to current user as owner when local-only or before server responds
  const ownerFallback: TeamMember = {
    id: session.user.id || "local-owner",
    userId: session.user.id || "local-owner",
    name: session.user.name || "Owner",
    email: session.user.email || "",
    role: workspaceRole || "owner",
    status: "active",
  };

  const allMembers: TeamMember[] =
    teams && Array.isArray(teams.members) && teams.members.length > 0
      ? teams.members
      : [ownerFallback];

  const q = searchQuery.trim().toLowerCase();
  const filteredMembers = allMembers.filter((m) => {
    if (!q) return true;
    return (
      (m.name || "").toLowerCase().includes(q) ||
      (m.email || "").toLowerCase().includes(q) ||
      (m.role || "").toLowerCase().includes(q)
    );
  });

  const activeCount = teams ? teams.seatsUsed : allMembers.length;
  const isProExpired = pro && !!teams?.isExpired;
  const workspaceDisplayName = workspace?.name || teams?.workspaceName || "Workspace";

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || !workspace?.id) return;
    if (!pro || !workspace.isSynced) {
      setInviteError(!pro ? t("ws.inviteProRequired") : t("ws.inviteSyncRequired"));
      return;
    }

    setBusy("invite");
    setInviteError("");
    setInviteSuccess("");
    try {
      await inviteMember(workspace.id, inviteEmail.trim(), inviteRole);
      setInviteSuccess(t("ws.invitationSent"));
      setInviteEmail("");
      await loadCloudData();
      setTimeout(() => {
        setShowInviteModal(false);
        setInviteSuccess("");
      }, 700);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal || !workspace?.id) return;
    setActionError("");
    setBusy("confirm");
    try {
      if (actionModal.type === "remove_member") {
        await removeMember(workspace.id, actionModal.member.userId);
        await loadCloudData();
        showNotice(t("ws.removedMember", { email: actionModal.member.email }));
      } else if (actionModal.type === "delete") {
        if (workspace.isSynced) {
          if (!confirmPassword) {
            setActionError(t("ws.passwordRequiredDelete"));
            setBusy(null);
            return;
          }
          await deleteCloudWorkspace(workspace.id, confirmPassword);
        } else {
          await deleteWorkspaceLocal(workspace.id);
        }
        setActionModal(null);
        setConfirmPassword("");
        if (onWorkspaceRemoved) {
          await onWorkspaceRemoved();
        } else {
          await onRefreshWorkspaces();
        }
        return;
      } else if (actionModal.type === "leave") {
        if (!confirmPassword) {
          setActionError(t("ws.passwordRequiredLeave"));
          setBusy(null);
          return;
        }
        await leaveCloudWorkspace(workspace.id, confirmPassword);
        setActionModal(null);
        setConfirmPassword("");
        if (onWorkspaceRemoved) {
          await onWorkspaceRemoved();
        } else {
          await onRefreshWorkspaces();
        }
        return;
      }
      setActionModal(null);
      setConfirmPassword("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page ws-page">
      {/* Header */}
      <div className="ws-header">
        <div>
          <div className="ws-title-row">
            <h1 className="ws-title">{t("ws.title")}</h1>
            {isSynced ? (
              <span className="ws-badge ws-badge-live">
                <span className="ws-pulse-dot" />
                {t("ws.liveServerData")}
              </span>
            ) : (
              <span className="ws-badge ws-badge-local">
                <span className="ws-pulse-dot" />
                {t("ws.localData")}
              </span>
            )}
            {pro && !isProExpired && (
              <span className="ws-badge ws-badge-pro">
                <Icon name="award" size={12} />
                {t("ws.proActive")}
              </span>
            )}
            {isProExpired && (
              <span className="ws-badge ws-badge-expired">
                <Icon name="xCircle" size={12} />
                {t("ws.proExpired")}
              </span>
            )}
            {!pro && (
              <span className="ws-badge ws-badge-free">
                <Icon name="user" size={12} />
                {t("ws.freePlan")}
              </span>
            )}
          </div>
          <div className="ws-subtitle">
            {t("ws.subtitle")}
          </div>
        </div>

        <div className="ws-header-actions">
          <button
            type="button"
            className="ws-icon-btn"
            disabled={loading || !!busy}
            onClick={() => void loadCloudData()}
            title={t("ws.refreshTeams")}
            aria-label={t("ws.refreshTeams")}
          >
            <Icon name="refresh" size={15} />
          </button>
          <button
            type="button"
            className="ws-primary-btn"
            disabled={isProExpired}
            onClick={() => {
              setInviteError("");
              setInviteSuccess("");
              setShowInviteModal(true);
            }}
          >
            <Icon name="userPlus" size={15} />
            {t("ws.inviteMember")}
          </button>
        </div>
      </div>

      {statusMsg && <div className="ws-notice ws-notice-ok">{statusMsg}</div>}
      {errorMsg && <div className="ws-notice ws-notice-err">{errorMsg}</div>}

      {/* Team Members Summary Card */}
      <section className="ws-summary-card">
        <div className="ws-summary-left">
          <div className="ws-summary-title">
            <Icon name="users" size={15} />
            <span>{t("ws.teamMembers")}</span>
          </div>
          <div className="ws-summary-desc">
            {t("ws.activeMembersIn")}{" "}
            <strong className="ws-name-highlight">{workspaceDisplayName}</strong>
            <button
              type="button"
              className="ws-inline-edit"
              title={t("ws.renameWorkspace")}
              aria-label={t("ws.renameWorkspace")}
              onClick={() => {
                setRenameDraft(workspaceDisplayName);
                setShowRenameModal(true);
              }}
            >
              <Icon name="edit" size={12} />
            </button>
          </div>
        </div>

        <div className="ws-summary-right">
          {pro && isSynced && (
            <button
              type="button"
              className="ws-sync-pill"
              disabled={!!busy}
              title={t("ws.syncTooltip")}
              onClick={() =>
                void runAction("sync", async () => {
                  await syncWorkspaces();
                  await onRefreshWorkspaces();
                  await loadCloudData();
                  showNotice(t("ws.syncedFromServer"));
                })
              }
            >
              <Icon name="cloud" size={13} />
              {busy === "sync" ? t("ws.syncing") : t("ws.sync")}
            </button>
          )}
          <button
            type="button"
            className="ws-renew-btn"
            onClick={() => onOpenUpgrade?.()}
            title={pro ? t("ws.renewTooltip") : t("topbar.upgradeToProTitle")}
          >
            <Icon name="refresh" size={13} />
            <span>{pro ? t("ws.renew") : t("ws.upgrade")}</span>
          </button>

          <div className="ws-counter">
            <span className="ws-counter-num">{activeCount}</span>
            <span className="ws-counter-label">{t("ws.activeMembersLabel")}</span>
          </div>
        </div>
      </section>

      {/* Active Members Table Card */}
      <section className="ws-table-card">
        <div className="ws-table-topbar">
          <div className="ws-table-title">
            <span>{t("ws.activeMembersTitle")}</span>
            <span className="ws-count-pill">{filteredMembers.length}</span>
          </div>

          <div className="ws-search-wrap">
            <Icon name="search" size={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("ws.searchMembersPlaceholder")}
            />
          </div>
        </div>

        <div className="ws-table-head">
          <div className="ws-col-member">{t("ws.col.member")}</div>
          <div className="ws-col-role">{t("ws.col.role")}</div>
          <div className="ws-col-access">{t("ws.col.access")}</div>
          <div className="ws-col-status">{t("ws.col.status")}</div>
          <div className="ws-col-action">{t("ws.col.action")}</div>
        </div>

        {loading && !teams ? (
          <div className="ws-table-empty">{t("ws.fetchingMembers")}</div>
        ) : filteredMembers.length === 0 ? (
          <div className="ws-table-empty">
            {searchQuery ? t("ws.noMatchingMembers") : t("ws.noActiveMembers")}
          </div>
        ) : (
          <div className="ws-table-body">
            {filteredMembers.map((m) => {
              const roleLower = (m.role || "member").toLowerCase();
              const isMemberOwner = roleLower === "owner";
              const isMemberAdmin = roleLower === "admin";
              const statusLower = (m.status || "active").toLowerCase();
              const expiry = statusLower === "pending" ? formatExpiry(m.expiresAtUnix, m.isExpired) : null;
              const initial = (m.name || m.email || "U").charAt(0).toUpperCase();

              return (
                <div key={m.id || m.email} className="ws-table-row">
                  <div className="ws-col-member ws-member-cell">
                    <div
                      className={`ws-avatar ${
                        isMemberOwner ? "owner" : isMemberAdmin ? "admin" : "member"
                      }`}
                    >
                      {initial}
                    </div>
                    <div className="ws-member-meta">
                      <div className="ws-member-name">{m.name || t("ws.unnamedUser")}</div>
                      <div className="ws-member-email mono">{m.email}</div>
                    </div>
                  </div>

                  <div className="ws-col-role">
                    <span
                      className={`ws-role-pill ${
                        isMemberOwner ? "owner" : isMemberAdmin ? "admin" : "member"
                      }`}
                    >
                      <Icon name={isMemberOwner || isMemberAdmin ? "shield" : "user"} size={12} />
                      {formatRoleLabel(m.role)}
                    </span>
                  </div>

                  <div className="ws-col-access">
                    <span className="ws-access-pill">
                      <Icon name="infinity" size={13} />
                      {t("ws.allProjects")}
                    </span>
                  </div>

                  <div className="ws-col-status">
                    {statusLower === "active" ? (
                      <span className="ws-status-pill active">
                        <span className="ws-status-dot" />
                        {t("ws.statusActive")}
                      </span>
                    ) : expiry?.isExpired ? (
                      <div className="ws-status-stack">
                        <span className="ws-status-pill expired">{t("ws.statusExpired")}</span>
                        <span className="ws-expiry-sub">{t("ws.over48h")}</span>
                      </div>
                    ) : (
                      <div className="ws-status-stack">
                        <span className="ws-status-pill pending">
                          <span className="ws-status-dot" />
                          {t("ws.statusPending")}
                        </span>
                        {expiry && <span className="ws-expiry-sub mono">{expiry.text}</span>}
                      </div>
                    )}
                  </div>

                  <div className="ws-col-action">
                    {statusLower === "pending" && canManageMembers && isSynced ? (
                      <div className="ws-row-actions">
                        <button
                          type="button"
                          className="ws-row-icon-btn"
                          title={t("ws.resendInvitation")}
                          disabled={!!busy}
                          onClick={() =>
                            void runAction(`resend-${m.userId}`, async () => {
                              await resendInvitation(workspace!.id, m.userId);
                              showNotice(t("ws.invitationResent", { email: m.email }));
                            })
                          }
                        >
                          <Icon name="send" size={14} />
                        </button>
                        <button
                          type="button"
                          className="ws-row-icon-btn danger"
                          title={t("ws.revokeInvitation")}
                          disabled={!!busy}
                          onClick={() =>
                            void runAction(`revoke-${m.userId}`, async () => {
                              await revokeInvitation(workspace!.id, m.userId);
                              await loadCloudData();
                              showNotice(t("ws.invitationRevoked", { email: m.email }));
                            })
                          }
                        >
                          <Icon name="xCircle" size={14} />
                        </button>
                      </div>
                    ) : canManageMembers && !isMemberOwner && isSynced ? (
                      <button
                        type="button"
                        className="ws-row-icon-btn danger"
                        title={t("ws.removeMember")}
                        onClick={() => {
                          setActionError("");
                          setConfirmPassword("");
                          setActionModal({ type: "remove_member", member: m });
                        }}
                      >
                        <Icon name="userMinus" size={15} />
                      </button>
                    ) : (
                      <span className="ws-lock-icon" title={t("ws.ownerProtected")}>
                        <Icon name="lock" size={15} />
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Danger Zone Card */}
      <section className="ws-danger-card">
        <div className="ws-danger-info">
          <div className="ws-danger-title">
            <Icon name="xCircle" size={16} />
            <span>{t("ws.dangerZone")}</span>
          </div>
          <div className="ws-danger-desc">
            {isOwner ? t("ws.dangerOwnerDesc") : t("ws.dangerMemberDesc")}
          </div>
        </div>

        <div>
          {isOwner ? (
            workspaceCount <= 1 ? (
              <span className="ws-protected-pill" title={t("ws.lastWorkspaceTitle")}>
                <Icon name="lock" size={13} />
                {t("ws.lastWorkspaceProtected")}
              </span>
            ) : (
              <button
                type="button"
                className="ws-danger-btn"
                onClick={() => {
                  setActionError("");
                  setConfirmPassword("");
                  setActionModal({ type: "delete" });
                }}
              >
                <Icon name="trash" size={14} />
                {t("ws.deleteWorkspace")}
              </button>
            )
          ) : (
            <button
              type="button"
              className="ws-danger-btn"
              onClick={() => {
                setActionError("");
                setConfirmPassword("");
                setActionModal({ type: "leave" });
              }}
            >
              <Icon name="logout" size={14} />
              {t("ws.leaveWorkspace")}
            </button>
          )}
        </div>
      </section>

      {/* Cloud Sync Push/Pull Controls (subtle, only when synced) */}
      {pro && isSynced && (
        <section className="ws-sync-bar">
          <div className="ws-sync-bar-info">
            <span className="ws-sync-bar-title">{t("ws.e2eeSyncTitle")}</span>
            <span className="ws-sync-bar-sub mono">
              {`${t("ws.revision", { rev: workspace?.revision ?? 0 })}${workspace?.updatedAt ? ` · ${workspace.updatedAt}` : ""}`}
            </span>
          </div>
          <div className="ws-sync-bar-actions">
            <button
              type="button"
              className="ws-refresh-btn"
              disabled={!!busy}
              onClick={() =>
                void runAction("pull", async () => {
                  const r = await pullWorkspace(workspace!.id);
                  await onRefreshWorkspaces();
                  showNotice(r.pulled ? t("ws.pulledRev", { rev: r.revision }) : t("ws.noRemoteSnapshot"));
                })
              }
            >
              {busy === "pull" ? t("ws.pulling") : t("ws.pull")}
            </button>
            <button
              type="button"
              className="ws-primary-btn"
              disabled={!!busy}
              onClick={() =>
                void runAction("push", async () => {
                  const r = await pushWorkspace(workspace!.id);
                  await onRefreshWorkspaces();
                  showNotice(t("ws.pushedRev", { rev: r.revision }));
                })
              }
            >
              {busy === "push" ? t("ws.pushing") : t("ws.push")}
            </button>
          </div>
        </section>
      )}

      {/* Pending Incoming Invitations (only shown when non-empty) */}
      {pro && invitations.length > 0 && (
        <section className="ws-table-card">
          <div className="ws-table-topbar">
            <div className="ws-table-title">
              <span>{t("ws.pendingInvitations")}</span>
              <span className="ws-count-pill">{invitations.length}</span>
            </div>
          </div>
          <div className="ws-table-body">
            {invitations.map((inv) => (
              <div key={inv.id} className="ws-invite-row">
                <div>
                  <div className="ws-member-name">{inv.workspaceName}</div>
                  <div className="ws-member-email mono">
                    {t("ws.invitedBy", { name: inv.inviterName, role: formatRoleLabel(inv.role) })}
                  </div>
                </div>
                <div className="ws-row-actions">
                  <button
                    type="button"
                    className="ws-primary-btn"
                    disabled={!!busy}
                    onClick={() =>
                      void runAction(`accept-${inv.id}`, async () => {
                        const ws = await acceptInvitation(inv.id, inv.dekEncrypted ?? "");
                        await onRefreshWorkspaces();
                        await loadCloudData();
                        onSelectWorkspace(ws.id);
                        showNotice(t("ws.joinedWorkspace", { name: ws.name }));
                      })
                    }
                  >
                    {t("ws.accept")}
                  </button>
                  <button
                    type="button"
                    className="ws-refresh-btn"
                    disabled={!!busy}
                    onClick={() =>
                      void runAction(`reject-${inv.id}`, async () => {
                        await rejectInvitation(inv.id);
                        await loadCloudData();
                        showNotice(t("ws.invitationRejected"));
                      })
                    }
                  >
                    {t("ws.reject")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Invite Member Modal */}
      {showInviteModal && (
        <div className="overlay" onMouseDown={() => setShowInviteModal(false)}>
          <div className="modal ws-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="ws-modal-head">
              <h2>
                <Icon name="userPlus" size={16} />
                {t("ws.inviteNewMember")}
              </h2>
              <button type="button" className="icon-btn" onClick={() => setShowInviteModal(false)} aria-label={t("common.close")}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleInviteSubmit} className="ws-modal-form">
              {inviteError && <div className="ws-notice ws-notice-err">{inviteError}</div>}
              {inviteSuccess && <div className="ws-notice ws-notice-ok">{inviteSuccess}</div>}

              <div className="field">
                <label>{t("ws.emailRequired")}</label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="e.g. member@example.com"
                />
              </div>

              <div className="field">
                <label>{t("ws.workspaceRole")}</label>
                <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                  <option value="admin">{t("ws.roleAdmin")}</option>
                  <option value="member">{t("ws.roleMember")}</option>
                  <option value="viewer">{t("ws.roleViewer")}</option>
                </select>
              </div>

              <div className="footer">
                <button type="button" className="btn" onClick={() => setShowInviteModal(false)}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className="ws-primary-btn" disabled={busy === "invite" || !inviteEmail.trim()}>
                  <Icon name="send" size={13} />
                  {busy === "invite" ? t("ws.sending") : t("ws.sendInvitation")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Workspace Modal */}
      {showRenameModal && (
        <div className="overlay" onMouseDown={() => setShowRenameModal(false)}>
          <div className="modal ws-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="ws-modal-head">
              <h2>
                <Icon name="edit" size={15} />
                {t("ws.renameWorkspace")}
              </h2>
              <button type="button" className="icon-btn" onClick={() => setShowRenameModal(false)} aria-label={t("common.close")}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!renameDraft.trim()) return;
                onRename(renameDraft.trim());
                setShowRenameModal(false);
              }}
              className="ws-modal-form"
            >
              <div className="field">
                <label>{t("ws.workspaceName")}</label>
                <input
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  placeholder="My Workspace"
                />
              </div>
              <div className="footer">
                <button type="button" className="btn" onClick={() => setShowRenameModal(false)}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className="ws-primary-btn" disabled={!renameDraft.trim()}>
                  {t("common.save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete / Leave / Remove Member Confirm Modal */}
      {actionModal && (
        <div className="overlay" onMouseDown={() => setActionModal(null)}>
          <div className="modal ws-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="ws-modal-head">
              <h2 style={{ color: "#f87171" }}>
                <Icon name="xCircle" size={16} />
                {actionModal.type === "delete"
                  ? t("ws.deleteWorkspace")
                  : actionModal.type === "leave"
                  ? t("ws.leaveWorkspace")
                  : t("ws.removeMember")}
              </h2>
              <button type="button" className="icon-btn" onClick={() => setActionModal(null)} aria-label={t("common.close")}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleConfirmAction} className="ws-modal-form">
              {actionError && <div className="ws-notice ws-notice-err">{actionError}</div>}
              <p className="ws-modal-desc">
                {actionModal.type === "delete"
                  ? t("ws.confirmDeleteDesc", { name: workspaceDisplayName })
                  : actionModal.type === "leave"
                  ? t("ws.confirmLeaveDesc", { name: workspaceDisplayName })
                  : t("ws.confirmRemoveDesc", { email: actionModal.member.email, name: workspaceDisplayName })}
              </p>
              {(actionModal.type === "delete" && isSynced) || actionModal.type === "leave" ? (
                <div className="field">
                  <label>{t("ws.confirmPasswordLabel")}</label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t("ws.confirmPasswordPlaceholder")}
                  />
                </div>
              ) : null}
              <div className="footer">
                <button type="button" className="btn" onClick={() => setActionModal(null)}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className="ws-danger-btn" disabled={busy === "confirm"}>
                  {busy === "confirm"
                    ? t("common.processing")
                    : actionModal.type === "delete"
                    ? t("ws.deletePermanently")
                    : actionModal.type === "leave"
                    ? t("ws.leaveWorkspace")
                    : t("ws.remove")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function SftpPage() {
  return (
    <div className="page">
      <h1>SFTP</h1>
      <div className="card muted">
        <div>Integrated file transfer is coming soon.</div>
        <div className="dropzone">Drop files here to upload</div>
      </div>
    </div>
  );
}

function formatIDR(amount: number): string {
  try {
    return `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(amount || 0)}`;
  } catch {
    return `Rp ${amount || 0}`;
  }
}

function formatDateSlash(raw?: string): string {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatInvoiceDateTime(raw?: string): string {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatPlanLabel(inv: InvoiceItem): string {
  const period = inv.billingPeriod
    ? inv.billingPeriod.charAt(0).toUpperCase() + inv.billingPeriod.slice(1).toLowerCase()
    : "";
  return period ? `Pro (${period})` : "Pro";
}

function formatStatusLabel(st: string): string {
  if (!st) return "Unknown";
  return st.charAt(0).toUpperCase() + st.slice(1).toLowerCase();
}

export function InvoicesPage({
  session,
  workspaceName,
  refreshKey = 0,
  onOpenUpgrade,
}: {
  session: Session;
  workspaceName?: string;
  refreshKey?: number;
  onOpenUpgrade?: () => void;
}) {
  const { t } = useI18n();
  const pro = isProActive(session.user);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [detail, setDetail] = useState<InvoiceItem | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailMsg, setDetailMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await listInvoices({ product: "term", page: 1, limit: 100 });
      setItems(Array.isArray(res?.invoices) ? res.invoices : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const filtered = items.filter((inv) => {
    if (statusFilter !== "all" && inv.status.toLowerCase() !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (q && !inv.id.toLowerCase().includes(q) && !(inv.paymentMethod || "").toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * limit;
  const pageItems = filtered.slice(startIdx, startIdx + limit);
  const showingFrom = total === 0 ? 0 : startIdx + 1;
  const showingTo = Math.min(total, startIdx + pageItems.length);

  return (
    <div className="page inv-page">
      {/* Header */}
      <div className="inv-header">
        <div>
          <h1 className="inv-title">{t("inv.title")}</h1>
          <div className="inv-subtitle">
            {workspaceName
              ? t("inv.subtitleWorkspace", { name: workspaceName })
              : t("inv.subtitle")}
          </div>
        </div>
        <button type="button" className="btn inv-refresh-btn" disabled={loading} onClick={() => void load()}>
          <Icon name="refresh" size={14} /> {loading ? t("common.loading") : t("common.refresh")}
        </button>
      </div>

      {/* Plan status banner */}
      <div className="inv-plan-card">
        <div className="inv-plan-info">
          <div className="inv-plan-row">
            <span className={`inv-plan-pill ${pro ? "pro" : "free"}`}>
              {pro ? t("inv.proPlan") : t("inv.freePlan")}
            </span>
            {pro && session.user.subscription_end_at && (
              <span className="inv-valid-until">
                {t("inv.validUntil", { date: formatDateSlash(session.user.subscription_end_at) })}
              </span>
            )}
          </div>
          <div className="inv-plan-desc">
            {pro ? t("inv.proDesc") : t("inv.freeDesc")}
          </div>
        </div>
        <button
          type="button"
          className="btn inv-extend-btn"
          onClick={() => onOpenUpgrade?.()}
        >
          {pro ? t("settings.users.extendPro") : t("settings.users.upgradeToPro")}
        </button>
      </div>

      {/* Search & Status filter bar */}
      <div className="inv-filter-bar">
        <div className="inv-search-wrap">
          <Icon name="search" size={15} />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t("inv.searchPlaceholder")}
          />
        </div>
        <label className="inv-status-select">
          <span>{t("inv.filterByStatus")}</span>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">{t("inv.status.all")}</option>
            <option value="paid">{t("inv.status.paid")}</option>
            <option value="pending">{t("inv.status.pending")}</option>
            <option value="expired">{t("inv.status.expired")}</option>
            <option value="cancelled">{t("inv.status.cancelled")}</option>
          </select>
        </label>
      </div>

      {error && (
        <div className="inv-error-box">{error}</div>
      )}

      {/* Table card */}
      <div className="inv-table-card">
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead>
              <tr>
                <th>{t("inv.col.id")}</th>
                <th>{t("inv.col.date")}</th>
                <th>{t("inv.col.type")}</th>
                <th>{t("inv.col.plan")}</th>
                <th>{t("inv.col.amount")}</th>
                <th>{t("inv.col.paymentMethod")}</th>
                <th>{t("inv.col.status")}</th>
                <th style={{ textAlign: "right" }}>{t("inv.col.action")}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="inv-empty-cell">{t("inv.loading")}</td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="inv-empty-cell">{t("inv.empty")}</td>
                </tr>
              ) : (
                pageItems.map((inv) => {
                  const totalAmt = inv.amount > 0 ? inv.amount : inv.price;
                  const typeLabel = inv.type
                    ? inv.type.charAt(0).toUpperCase() + inv.type.slice(1).toLowerCase()
                    : "-";
                  return (
                    <tr key={inv.id}>
                      <td className="mono inv-id-cell">{inv.id}</td>
                      <td className="inv-muted-cell">{formatInvoiceDateTime(inv.createdAt)}</td>
                      <td className="inv-type-cell">{typeLabel}</td>
                      <td className="inv-muted-cell">{formatPlanLabel(inv)}</td>
                      <td className="mono inv-amount-cell">{formatIDR(totalAmt)}</td>
                      <td className="inv-method-cell">{inv.paymentMethod || "-"}</td>
                      <td>
                        <span className={`inv-status-pill ${inv.status.toLowerCase()}`}>
                          <span className="inv-status-dot" />
                          {t(`inv.status.${inv.status.toLowerCase()}`) !== `inv.status.${inv.status.toLowerCase()}`
                            ? t(`inv.status.${inv.status.toLowerCase()}`)
                            : formatStatusLabel(inv.status)}
                        </span>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="inv-detail-btn"
                          onClick={() => setDetail(inv)}
                        >
                          {t("inv.viewDetails")} <Icon name="chevronRight" size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination footer */}
        <div className="inv-footer">
          <div className="inv-footer-left">
            <span>
              {t("inv.showing", { from: showingFrom, to: showingTo, total })}
            </span>
            <label className="inv-per-page">
              <span>{t("inv.perPage")}</span>
              <select
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value) || 10);
                  setPage(1);
                }}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>
          <div className="inv-footer-right">
            <button type="button" className="inv-page-btn" disabled={safePage <= 1} onClick={() => setPage(1)} title={t("inv.firstPage")}>
              «
            </button>
            <button type="button" className="inv-page-btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} title={t("inv.prevPage")}>
              ‹
            </button>
            <span className="inv-page-indicator mono">
              {t("inv.pageOf", { page: safePage, total: totalPages })}
            </span>
            <button type="button" className="inv-page-btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} title={t("inv.nextPage")}>
              ›
            </button>
            <button type="button" className="inv-page-btn" disabled={safePage >= totalPages} onClick={() => setPage(totalPages)} title={t("inv.lastPage")}>
              »
            </button>
          </div>
        </div>
      </div>

      {/* Invoice detail modal */}
      {detail && (
        <div className="overlay" onMouseDown={() => setDetail(null)}>
          <div className="modal inv-detail-modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="inv-detail-head">
              <h2>{t("inv.detailTitle")}</h2>
              <button type="button" className="icon-btn" onClick={() => setDetail(null)} aria-label={t("common.close")}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="inv-detail-grid">
              <div>
                <span className="inv-detail-label">{t("inv.col.id")}</span>
                <span className="mono inv-detail-value">{detail.id}</span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.col.status")}</span>
                <span className={`inv-status-pill ${detail.status.toLowerCase()}`}>
                  <span className="inv-status-dot" />
                  {t(`inv.status.${detail.status.toLowerCase()}`) !== `inv.status.${detail.status.toLowerCase()}`
                    ? t(`inv.status.${detail.status.toLowerCase()}`)
                    : formatStatusLabel(detail.status)}
                </span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.col.type")}</span>
                <span className="inv-detail-value" style={{ textTransform: "capitalize" }}>{detail.type || "-"}</span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.col.plan")}</span>
                <span className="inv-detail-value">{formatPlanLabel(detail)}</span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.col.amount")}</span>
                <span className="mono inv-detail-value">{formatIDR(detail.amount > 0 ? detail.amount : detail.price)}</span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.col.paymentMethod")}</span>
                <span className="inv-detail-value">{detail.paymentMethod || "-"}</span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.period")}</span>
                <span className="inv-detail-value">
                  {detail.periodStart && detail.periodEnd
                    ? `${formatDateSlash(detail.periodStart)} – ${formatDateSlash(detail.periodEnd)}`
                    : "-"}
                </span>
              </div>
              <div>
                <span className="inv-detail-label">{t("inv.createdAt")}</span>
                <span className="inv-detail-value">{formatInvoiceDateTime(detail.createdAt)}</span>
              </div>
              {detail.paidAt && (
                <div>
                  <span className="inv-detail-label">{t("inv.paidAt")}</span>
                  <span className="inv-detail-value">{formatInvoiceDateTime(detail.paidAt)}</span>
                </div>
              )}
              {detail.voucherCode && (
                <div>
                  <span className="inv-detail-label">{t("inv.voucher")}</span>
                  <span className="mono inv-detail-value">{detail.voucherCode}</span>
                </div>
              )}
            </div>
            {detailMsg && (
              <div className="inv-error-box" style={{ marginBottom: 12 }}>{detailMsg}</div>
            )}
            <div className="footer">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDetail(null);
                  setDetailMsg("");
                }}
              >
                {t("common.close")}
              </button>
              {detail.status.toLowerCase() === "pending" && (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={detailBusy}
                    onClick={async () => {
                      setDetailBusy(true);
                      setDetailMsg("");
                      try {
                        await cancelInvoice(detail.id);
                        setDetail(null);
                        await load();
                      } catch (e) {
                        setDetailMsg(e instanceof Error ? e.message : String(e));
                      } finally {
                        setDetailBusy(false);
                      }
                    }}
                  >
                    {t("upg.cancelInvoice") !== "upg.cancelInvoice" ? t("upg.cancelInvoice") : "Cancel Invoice"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={detailBusy}
                    onClick={async () => {
                      setDetailBusy(true);
                      setDetailMsg("");
                      try {
                        const res = await checkPaymentStatus(detail.id);
                        if (res?.isPaid) {
                          setDetail(null);
                          await load();
                        } else {
                          setDetailMsg(res?.statusMessage || `Status: ${res?.status || "pending"}`);
                        }
                      } catch (e) {
                        setDetailMsg(e instanceof Error ? e.message : String(e));
                      } finally {
                        setDetailBusy(false);
                      }
                    }}
                  >
                    {t("upg.checkStatus") !== "upg.checkStatus" ? t("upg.checkStatus") : "Check Status"}
                  </button>
                </>
              )}
              {detail.status === "pending" && detail.paymentUrl && (
                <button
                  type="button"
                  className="btn inv-extend-btn"
                  onClick={() => void openDownloadURL("", detail.paymentUrl)}
                >
                  {t("inv.payNow")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type HelpTabId = "quickstart" | "hosts" | "sftp" | "keychain" | "sessions" | "shortcuts";

interface HelpTopic {
  id: string;
  tab: HelpTabId;
  title: string;
  summary: string;
  keywords: string[];
  bullets?: string[];
  code?: string;
}

const HELP_TABS: { id: HelpTabId; labelKey: string; icon: IconName }[] = [
  { id: "quickstart", labelKey: "help.tab.quickstart", icon: "bolt" },
  { id: "hosts", labelKey: "help.tab.hosts", icon: "server" },
  { id: "sftp", labelKey: "help.tab.sftp", icon: "sftp" },
  { id: "keychain", labelKey: "help.tab.keychain", icon: "key" },
  { id: "sessions", labelKey: "help.tab.sessions", icon: "shield" },
  { id: "shortcuts", labelKey: "help.tab.shortcuts", icon: "help" },
];

export function HelpPage() {
  const { language, t } = useI18n();
  const isMac = navigator.userAgent.includes("Mac");
  const mod = isMac ? "⌘" : "Ctrl";
  const [activeTab, setActiveTab] = useState<HelpTabId>("quickstart");
  const [searchQuery, setSearchQuery] = useState("");

  const topics: HelpTopic[] = language === "id"
    ? [
        {
          id: "qs-overview",
          tab: "quickstart",
          title: "Selamat Datang di Koda Term",
          summary:
            "Koda Term adalah klien terminal SSH yang cepat dan minimalis dengan SFTP terintegrasi, penyimpanan keychain terenkripsi, cuplikan perintah, dan sinkronisasi cloud E2EE.",
          keywords: ["mulai", "ringkasan", "ssh", "terminal", "koda term"],
          bullets: [
            "Buka tampilan Host untuk menambahkan server SSH atau memulai koneksi cepat.",
            "Gunakan tab dan split pane untuk memantau beberapa server secara bersamaan.",
            "Ganti bahasa, tema, dan kelola perangkat aktif kapan saja dari Pengaturan.",
          ],
        },
        {
          id: "qs-connect",
          tab: "quickstart",
          title: "Koneksi Cepat",
          summary:
            "Terhubung ke server mana pun secara instan tanpa menyimpannya terlebih dahulu dari kolom pencarian Host.",
          keywords: ["cepat", "koneksi", "ssh", "port", "host"],
          code: "ssh user@hostname -p 22",
          bullets: [
            "Ketik perintah SSH di kolom pencarian Host lalu tekan Enter.",
            "Koda Term akan membuka tab terminal baru dan langsung terhubung.",
          ],
        },
        {
          id: "hosts-manage",
          tab: "hosts",
          title: "Mengelola Host & Grup",
          summary:
            "Kelompokkan server Anda ke dalam grup, simpan detail koneksi, dan gunakan ulang kredensial di berbagai host.",
          keywords: ["host", "grup", "ssh", "server", "kredensial"],
          bullets: [
            "Buat host dengan hostname, port, username, dan metode autentikasi pilihan.",
            "Gunakan kolom pencarian untuk menyaring host berdasarkan nama, alamat, atau grup.",
            "Klik kanan pada host untuk mengubah atau menghapusnya.",
          ],
        },
        {
          id: "hosts-snippets",
          tab: "hosts",
          title: "Palet Cuplikan Perintah",
          summary:
            "Simpan perintah shell yang sering digunakan sebagai cuplikan dan jalankan di terminal aktif mana pun.",
          keywords: ["cuplikan", "snippet", "perintah", "palet", "pintasan"],
          bullets: [
            `Tekan ${mod}+P di dalam aplikasi untuk membuka palet cuplikan.`,
            "Pilih cuplikan untuk menyisipkan atau menjalankannya di sesi SSH aktif.",
          ],
        },
        {
          id: "sftp-dual",
          tab: "sftp",
          title: "Browser SFTP Dua Panel",
          summary:
            "Jelajahi file lokal dan remote secara berdampingan untuk mengunggah, mengunduh, mengubah nama, atau menghapus file.",
          keywords: ["sftp", "unggah", "unduh", "panel", "pembatas"],
          bullets: [
            "Seret pembatas antara panel kiri dan kanan untuk mengubah ukurannya.",
            "Klik ganda pembatas untuk mengembalikan pembagian ke 50/50.",
            "Klik kanan file atau folder untuk mengubah nama, membuat folder, atau menghapus.",
          ],
        },
        {
          id: "keychain-vault",
          tab: "keychain",
          title: "Keychain & Kunci SSH",
          summary:
            "Simpan private key SSH, kata sandi, dan passphrase dengan aman di brankas lokal terenkripsi.",
          keywords: ["keychain", "kunci ssh", "kata sandi", "brankas", "keamanan"],
          bullets: [
            "Tambahkan identitas yang dapat dipakai ulang di tampilan Keychain dan hubungkan ke host mana pun.",
            "Rahasia sensitif dienkripsi sebelum disinkronkan ke perangkat Anda lainnya.",
          ],
        },
        {
          id: "keychain-sync",
          tab: "keychain",
          title: "Sinkronisasi Terenkripsi End-to-End",
          summary:
            "Sinkronkan workspace, host, dan cuplikan di semua perangkat yang masuk dengan akun Koda yang sama.",
          keywords: ["sinkronisasi", "sync", "cloud", "e2ee", "workspace"],
          bullets: [
            "Masuk dengan akun Koda yang sama seperti di Koda API atau Koda DB.",
            "Sesi Anda dibagikan secara aman melalui keychain sistem operasi.",
          ],
        },
        {
          id: "sessions-manage",
          tab: "sessions",
          title: "Sesi Aktif & Perangkat",
          summary:
            "Koda membatasi maksimal 3 perangkat yang masuk bersamaan per akun demi keamanan.",
          keywords: ["sesi", "perangkat", "keluar", "logout", "batas", "3"],
          bullets: [
            "Buka Pengaturan → Sesi untuk melihat semua perangkat aktif, alamat IP, dan waktu terakhir aktif.",
            "Keluarkan perangkat tertentu atau gunakan Keluar dari Semua Perangkat Lain.",
            "Masuk di perangkat ke-4 akan otomatis mengeluarkan sesi aktif terlama.",
          ],
        },
        {
          id: "sessions-updates",
          tab: "sessions",
          title: "Pembaruan & Dukungan",
          summary:
            "Periksa rilis terbaru Koda Term dan hubungi tim dukungan.",
          keywords: ["pembaruan", "update", "versi", "rilis", "dukungan"],
          bullets: [
            "Buka Pengaturan → Tentang → Periksa Pembaruan untuk melihat versi terbaru dan catatan rilis.",
            "Kunjungi kodahq.cloud untuk dokumentasi, tagihan, dan dukungan.",
          ],
        },
        {
          id: "faq-shortcuts",
          tab: "shortcuts",
          title: "Pintasan Keyboard",
          summary: "Percepat alur kerja Anda dengan pintasan keyboard bawaan.",
          keywords: ["keyboard", "pintasan", "shortcut", "cmd", "ctrl", "esc"],
        },
      ]
    : [
        {
          id: "qs-overview",
          tab: "quickstart",
          title: "Welcome to Koda Term",
          summary:
            "Koda Term is a fast, minimal SSH terminal client with integrated SFTP, encrypted keychain storage, snippets, and E2EE cloud sync.",
          keywords: ["start", "overview", "ssh", "terminal", "koda term"],
          bullets: [
            "Open the Hosts view to add SSH servers or launch a quick connection.",
            "Use tabs and split panes to monitor multiple servers side-by-side.",
            "Switch language, themes, and manage active devices anytime from Settings.",
          ],
        },
        {
          id: "qs-connect",
          tab: "quickstart",
          title: "Quick Connect",
          summary:
            "Connect to any server instantly without saving it first from the Hosts search bar.",
          keywords: ["quick", "connect", "ssh", "port", "host"],
          code: "ssh user@hostname -p 22",
          bullets: [
            "Type the SSH command in the Hosts search bar and press Enter.",
            "Koda Term will open a new terminal tab and connect directly.",
          ],
        },
        {
          id: "hosts-manage",
          tab: "hosts",
          title: "Managing Hosts & Groups",
          summary:
            "Organize your servers into groups, store connection details, and reuse credentials across hosts.",
          keywords: ["hosts", "group", "tag", "ssh", "server", "credential"],
          bullets: [
            "Create a host with hostname, port, username, and optional jump/key configuration.",
            "Use the search bar to quickly filter hosts by name, address, or group.",
            "Right-click a host to edit, duplicate, open SFTP, or delete it.",
          ],
        },
        {
          id: "hosts-snippets",
          tab: "hosts",
          title: "Snippets Palette",
          summary:
            "Save frequently used shell commands as snippets and run them in any active terminal.",
          keywords: ["snippet", "command", "palette", "shortcut"],
          bullets: [
            `Press ${mod}+P inside the app to open the Snippets palette.`,
            "Select a snippet to insert or execute it in the active SSH session.",
          ],
        },
        {
          id: "sftp-dual",
          tab: "sftp",
          title: "Dual-Pane SFTP Browser",
          summary:
            "Browse local and remote files side-by-side to upload, download, rename, or remove files.",
          keywords: ["sftp", "upload", "download", "pane", "divider", "resize"],
          bullets: [
            "Drag the divider between the left and right panes to resize.",
            "Double-click the divider to reset the split back to 50/50.",
            "Right-click files or folders for rename, create directory, and delete actions.",
          ],
        },
        {
          id: "keychain-vault",
          tab: "keychain",
          title: "Keychain & SSH Keys",
          summary:
            "Store SSH private keys, passwords, and passphrases securely in your local encrypted vault.",
          keywords: ["keychain", "ssh key", "password", "vault", "security"],
          bullets: [
            "Add reusable identities in the Keychain view and attach them to any host.",
            "Sensitive secrets are encrypted before syncing across your devices.",
          ],
        },
        {
          id: "keychain-sync",
          tab: "keychain",
          title: "End-to-End Encrypted Sync",
          summary:
            "Sync your workspaces, hosts, and snippets across devices signed into the same Koda account.",
          keywords: ["sync", "cloud", "e2ee", "workspace", "backup"],
          bullets: [
            "Sign in with the same Koda account used in Koda API or Koda DB.",
            "Your session is shared securely through the OS keychain.",
          ],
        },
        {
          id: "sessions-manage",
          tab: "sessions",
          title: "Active Sessions & Devices",
          summary:
            "Koda enforces a maximum of 3 concurrent logged-in devices per account for security.",
          keywords: ["session", "device", "sign out", "logout", "limit", "3"],
          bullets: [
            "Open Settings → Sessions to view all active devices, IP addresses, and last active times.",
            "Sign out individual remote devices or use Sign Out All Other Devices.",
            "Signing in on a 4th device automatically evicts the oldest active session.",
          ],
        },
        {
          id: "sessions-updates",
          tab: "sessions",
          title: "Updates & Support",
          summary:
            "Check for the latest Koda Term release and reach out for support.",
          keywords: ["update", "version", "release", "support", "contact"],
          bullets: [
            "Open Settings → About → Check for Updates to see new versions and changelogs.",
            "Visit kodahq.cloud for documentation, billing, and support.",
          ],
        },
        {
          id: "faq-shortcuts",
          tab: "shortcuts",
          title: "Keyboard Shortcuts",
          summary: "Speed up your workflow with built-in keyboard shortcuts.",
          keywords: ["keyboard", "shortcut", "hotkey", "cmd", "ctrl", "esc"],
        },
      ];

  const shortcuts = [
    { label: t("help.shortcut.palette"), keys: `${mod}+P` },
    { label: t("help.shortcut.quickConnect"), keys: "Enter" },
    { label: t("help.shortcut.closeModal"), keys: "Esc" },
    { label: t("help.shortcut.resetSftp"), keys: t("help.shortcut.doubleClickDivider") },
  ];

  const q = searchQuery.trim().toLowerCase();
  const filteredTopics = q
    ? topics.filter(
        (topic) =>
          topic.title.toLowerCase().includes(q) ||
          topic.summary.toLowerCase().includes(q) ||
          topic.keywords.some((k) => k.toLowerCase().includes(q)) ||
          topic.bullets?.some((b) => b.toLowerCase().includes(q))
      )
    : topics.filter((topic) => topic.tab === activeTab);

  return (
    <div className="help-shell">
      <header className="help-header">
        <div className="help-header-left">
          <div className="help-header-icon">
            <Icon name="help" size={18} />
          </div>
          <div>
            <h1 className="help-title">{t("help.title")}</h1>
            <p className="help-subtitle">{t("help.subtitle")}</p>
          </div>
        </div>
        <div className="help-search">
          <Icon name="search" size={14} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("help.searchPlaceholder")}
          />
          {searchQuery && (
            <button
              type="button"
              className="help-search-clear"
              onClick={() => setSearchQuery("")}
              aria-label={t("common.clearSearch")}
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </div>
      </header>

      <div className="help-body">
        <aside className="help-sidebar">
          {HELP_TABS.map((tab) => {
            const active = !q && activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`help-nav-item ${active ? "active" : ""}`}
                onClick={() => {
                  setSearchQuery("");
                  setActiveTab(tab.id);
                }}
              >
                <Icon name={tab.icon} size={15} />
                <span>{t(tab.labelKey)}</span>
              </button>
            );
          })}
        </aside>

        <main className="help-content">
          <div className="help-content-inner">
            {q && (
              <div className="help-results-count">
                {t("help.resultsCount", { count: filteredTopics.length, query: searchQuery })}
              </div>
            )}

            {filteredTopics.length === 0 ? (
              <div className="help-empty">
                <div className="strong">{t("help.emptyTitle")}</div>
                <div className="muted">{t("help.emptySub")}</div>
              </div>
            ) : (
              filteredTopics.map((topic) => (
                <section key={topic.id} className="help-topic-card">
                  <h2 className="help-topic-title">{topic.title}</h2>
                  <p className="help-topic-summary">{topic.summary}</p>

                  {topic.bullets && topic.bullets.length > 0 && (
                    <ul className="help-bullets">
                      {topic.bullets.map((item, idx) => (
                        <li key={idx}>
                          <Icon name="chevronRight" size={13} />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {topic.code && (
                    <pre className="help-code">{topic.code}</pre>
                  )}

                  {topic.id === "faq-shortcuts" && (
                    <div className="help-shortcuts">
                      {shortcuts.map((s) => (
                        <div key={s.label} className="help-shortcut-row">
                          <span className="muted">{s.label}</span>
                          <kbd>{s.keys}</kbd>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ))
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
