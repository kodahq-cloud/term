import { useCallback, useEffect, useRef, useState } from "react";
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
import { restoreSession } from "../auth";
import {
  cancelInvoice,
  checkPaymentStatus,
  createPaymentTransaction,
  listInvoices,
  type InvoiceItem,
  type PaymentTransaction,
} from "../billing";
import { deleteWorkspaceLocal } from "../db";
import { QrCodeImage } from "./QrCodeImage";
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
import { countGrantedAccess, FolderHostAccessModal } from "./FolderHostAccessModal";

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
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [accessMember, setAccessMember] = useState<TeamMember | null>(null);
  const [accessVersion, setAccessVersion] = useState(0);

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
      setFetchError(null);
      return;
    }
    setLoading(true);
    setFetchError(null);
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
    } catch (err) {
      setTeams(null);
      setFetchError(
        err instanceof Error && err.message
          ? err.message
          : "Failed to load team members from server. Please check your internet connection and try again."
      );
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

  const expiryDate = session.user.subscription_end_at ? new Date(session.user.subscription_end_at) : null;
  const hasValidExpiry = expiryDate && !Number.isNaN(expiryDate.getTime());
  const formattedExpiryDate = hasValidExpiry
    ? expiryDate.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })
    : null;
  const remainingDays = hasValidExpiry
    ? Math.max(0, Math.ceil((expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;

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
    <div className="flex-1 flex flex-col h-full bg-background overflow-hidden relative">
      {/* Offline / Error Overlay (matching Koda API) */}
      {fetchError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-6 bg-background/60 backdrop-blur-md">
          <div className="w-full max-w-md bg-surface border border-destructive/30 rounded-2xl p-6 shadow-2xl shadow-black/60 flex flex-col items-center text-center gap-4">
            <div className="size-16 rounded-2xl bg-destructive/15 border border-destructive/30 flex items-center justify-center text-destructive">
              <Icon name="xCircle" size={28} />
            </div>
            <div className="space-y-1.5">
              <h3 className="m-0 text-base font-bold text-foreground">
                {/unauthorized|forbidden|permission|expired|session/i.test(fetchError)
                  ? "Access or session error"
                  : "Unable to connect to server"}
              </h3>
              <p className="m-0 text-xs text-muted-foreground max-w-sm">{fetchError}</p>
            </div>
            <p className="m-0 text-xs text-muted-foreground/80 border-t border-border/60 pt-3 w-full">
              {/unauthorized|forbidden|permission|expired|session/i.test(fetchError)
                ? "Please retry or sign in again if your session or workspace permissions changed."
                : "Teams & Access Management requires an active server connection."}
            </p>
            <Button className="w-full" disabled={loading} onClick={() => void loadCloudData()}>
              <Icon name="refresh" size={15} />
              <span>{loading ? "Connecting..." : "Retry Online"}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className={`flex-1 flex flex-col h-full overflow-hidden transition-all duration-300 ${fetchError ? "filter blur-[5px] pointer-events-none select-none opacity-30" : ""}`}>
        {/* Fixed Header (matching Koda API) */}
        <div className="px-6 py-5 border-b border-border flex items-center justify-between gap-4 flex-wrap shrink-0 bg-surface-alt">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="m-0 text-base font-bold text-foreground">{t("ws.title")}</h1>
              {isSynced ? (
                <span className="inline-flex items-center gap-1.25 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-primary/14 text-primary border border-primary/30">
                  <span className="size-1.5 rounded-full bg-current animate-pulse" />
                  {t("ws.liveServerData")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.25 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-muted text-foreground border border-border-strong">
                  <span className="size-1.5 rounded-full bg-current" />
                  {t("ws.localData")}
                </span>
              )}
              {pro && !isProExpired && (
                <span className="inline-flex items-center gap-1.25 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-primary/14 text-primary border border-primary/35">
                  <Icon name="award" size={12} />
                  {t("ws.proActive")}
                </span>
              )}
              {isProExpired && (
                <span className="inline-flex items-center gap-1.25 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-destructive/14 text-destructive border border-destructive/35">
                  <Icon name="xCircle" size={12} />
                  {t("ws.proExpired")}
                </span>
              )}
              {!pro && (
                <span className="inline-flex items-center gap-1.25 px-2 py-0.5 rounded-[5px] text-2xs font-bold tracking-[0.05em] uppercase bg-muted text-foreground border border-border-strong">
                  <Icon name="user" size={12} />
                  {t("ws.freePlan")}
                </span>
              )}
              {pro && formattedExpiryDate && (
                <span
                  className={`inline-flex items-center gap-1.25 px-2 py-0.5 rounded-[5px] text-label font-medium border ${
                    isProExpired || (remainingDays !== null && remainingDays <= 7)
                      ? "bg-warning/10 text-warning border-warning/30"
                      : "bg-muted text-muted-foreground border-border"
                  }`}
                >
                  <span>
                    {isProExpired
                      ? `Expired: ${formattedExpiryDate}`
                      : `Expires: ${formattedExpiryDate}${remainingDays !== null ? ` (${remainingDays} hari lagi)` : ""}`}
                  </span>
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {t("ws.subtitle")}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="icon"
              disabled={loading || !!busy}
              onClick={() => void loadCloudData()}
              title={t("ws.refreshTeams")}
              aria-label={t("ws.refreshTeams")}
            >
              <Icon name="refresh" size={15} />
            </Button>
            <Button
              disabled={isProExpired}
              onClick={() => {
                setInviteError("");
                setInviteSuccess("");
                setShowInviteModal(true);
              }}
            >
              <Icon name="userPlus" size={15} />
              {t("ws.inviteMember")}
            </Button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-4">

      {statusMsg && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success">{statusMsg}</div>}
      {errorMsg && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-destructive/40 bg-destructive/12 text-destructive">{errorMsg}</div>}

      {/* Team Members Summary Card */}
      <section className="flex items-center justify-between gap-4 px-5 py-4 rounded-[10px] border border-border bg-surface flex-wrap">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.75 text-ui font-semibold text-foreground">
            <Icon name="users" size={15} />
            <span>{t("ws.teamMembers")}</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground flex-wrap">
            {t("ws.activeMembersIn")}{" "}
            <strong className="text-foreground font-semibold">{workspaceDisplayName}</strong>
            <button
              type="button"
              className="inline-flex items-center justify-center p-0.75 rounded border-0 bg-transparent text-muted-foreground cursor-pointer hover:text-foreground hover:bg-hover"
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

        <div className="flex items-center gap-3.5">
          {pro && isSynced && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 h-7.5 px-2.75 rounded-md border border-border-strong bg-elevated text-foreground text-xs font-medium cursor-pointer hover:bg-hover disabled:opacity-50"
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
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenUpgrade?.()}
            title={pro ? t("ws.renewTooltip") : t("topbar.upgradeToProTitle")}
          >
            <Icon name="refresh" size={13} />
            <span>{pro ? t("ws.renew") : t("ws.upgrade")}</span>
          </Button>

          <div className="flex flex-col items-end pl-2">
            <span className="text-lg font-bold text-foreground leading-tight font-mono">{activeCount}</span>
            <span className="text-2xs font-semibold tracking-[0.06em] text-muted-foreground mt-0.5">{t("ws.activeMembersLabel")}</span>
          </div>
        </div>
      </section>

      {/* Active Members Table Card */}
      <section className="rounded-xl border border-border bg-surface overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border flex-wrap">
          <div className="flex items-center gap-2 text-sm font-bold text-foreground">
            <span>{t("ws.activeMembersTitle")}</span>
            <span className="inline-flex items-center justify-center min-w-5.5 h-5 px-1.75 rounded-full bg-primary/16 text-primary border border-primary/25 text-label font-bold font-mono">{filteredMembers.length}</span>
          </div>

          <div className="relative flex items-center w-67.5 max-w-full text-muted-foreground">
            <span className="absolute left-2.5 pointer-events-none flex"><Icon name="search" size={14} /></span>
            <input
              className="w-full h-8 pl-8 pr-3 rounded-[7px] border border-border bg-background text-foreground text-xs outline-none focus:border-primary"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("ws.searchMembersPlaceholder")}
            />
          </div>
        </div>

        <div className="grid grid-cols-[4fr_2fr_3fr_2fr_1fr] items-center gap-3.5 px-5 py-3 text-label font-semibold tracking-[0.05em] text-muted-foreground uppercase border-b border-border bg-elevated/40">
          <div>{t("ws.col.member")}</div>
          <div>{t("ws.col.role")}</div>
          <div>{t("ws.col.access")}</div>
          <div className="flex justify-center">{t("ws.col.status")}</div>
          <div className="flex justify-end">{t("ws.col.action")}</div>
        </div>

        {loading && !teams ? (
          <div className="text-center text-muted-foreground px-5 py-8 text-xs">{t("ws.fetchingMembers")}</div>
        ) : filteredMembers.length === 0 ? (
          <div className="text-center text-muted-foreground px-5 py-8 text-xs">
            {searchQuery ? t("ws.noMatchingMembers") : t("ws.noActiveMembers")}
          </div>
        ) : (
          <div className="flex flex-col">
            {filteredMembers.map((m) => {
              const roleLower = (m.role || "member").toLowerCase();
              const isMemberOwner = roleLower === "owner";
              const isMemberAdmin = roleLower === "admin";
              const statusLower = (m.status || "active").toLowerCase();
              const expiry = statusLower === "pending" ? formatExpiry(m.expiresAtUnix, m.isExpired) : null;
              const initial = (m.name || m.email || "U").charAt(0).toUpperCase();
              const roleTone = isMemberOwner
                ? "bg-primary/14 text-primary border-primary/35"
                : isMemberAdmin
                  ? "bg-primary/14 text-primary border-primary/35"
                  : "bg-tunnel-remote/14 text-tunnel-remote border-tunnel-remote/35";

              return (
                <div key={m.id || m.email} className="grid grid-cols-[4fr_2fr_3fr_2fr_1fr] items-center gap-3.5 px-5 py-3.5 border-b border-border last:border-b-0 hover:bg-hover/30">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`size-9 rounded-full flex items-center justify-center text-ui font-bold shrink-0 border ${roleTone}`}
                    >
                      {initial}
                    </div>
                    <div className="min-w-0">
                      <div className="text-ui font-semibold text-foreground truncate">{m.name || t("ws.unnamedUser")}</div>
                      <div className="text-xs text-muted-foreground truncate font-mono">{m.email}</div>
                    </div>
                  </div>

                  <div>
                    <span
                      className={`inline-flex items-center gap-1.25 px-2.5 py-0.75 rounded-full text-label font-semibold border ${roleTone}`}
                    >
                      <Icon name={isMemberOwner || isMemberAdmin ? "shield" : "user"} size={12} />
                      {formatRoleLabel(m.role)}
                    </span>
                  </div>

                  <div>
                    {isMemberOwner || !workspace?.id ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-md text-label font-semibold bg-primary/12 text-primary border border-primary/30 font-mono">
                        <Icon name="infinity" size={13} />
                        All Folders &amp; Hosts
                      </span>
                    ) : (
                      (() => {
                        void accessVersion;
                        const info = countGrantedAccess(workspace.id, m.userId || m.id);
                        return (
                          <button
                            type="button"
                            onClick={() => setAccessMember(m)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-md text-label font-semibold bg-primary/12 hover:bg-primary/20 text-primary border border-primary/30 font-mono cursor-pointer transition-colors"
                            title="Manage Folder & Host Access"
                          >
                            <Icon name="folder" size={13} />
                            <span>{info.custom ? `${info.count} Selected` : "All Folders & Hosts"}</span>
                          </button>
                        );
                      })()
                    )}
                  </div>

                  <div className="flex justify-center">
                    {statusLower === "active" ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-md text-label font-semibold bg-primary/14 text-primary border border-primary/25">
                        <span className="size-1.5 rounded-full bg-current" />
                        {t("ws.statusActive")}
                      </span>
                    ) : expiry?.isExpired ? (
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-md text-label font-semibold bg-destructive/14 text-destructive border border-destructive/30">{t("ws.statusExpired")}</span>
                        <span className="text-2xs text-muted-foreground">{t("ws.over48h")}</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-0.5">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-md text-label font-semibold bg-warning/14 text-warning border border-warning/28">
                          <span className="size-1.5 rounded-full bg-current" />
                          {t("ws.statusPending")}
                        </span>
                        {expiry && <span className="text-2xs text-muted-foreground font-mono">{expiry.text}</span>}
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end">
                    {statusLower === "pending" && canManageMembers && isSynced ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="icon"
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
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="hover:text-destructive hover:bg-destructive/15"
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
                        </Button>
                      </div>
                    ) : canManageMembers && !isMemberOwner && isSynced ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hover:text-destructive hover:bg-destructive/15"
                        title={t("ws.removeMember")}
                        onClick={() => {
                          setActionError("");
                          setConfirmPassword("");
                          setActionModal({ type: "remove_member", member: m });
                        }}
                      >
                        <Icon name="userMinus" size={15} />
                      </Button>
                    ) : (
                      <span className="text-muted-foreground/60 inline-flex p-1.5" title={t("ws.ownerProtected")}>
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
      <section className="flex items-center justify-between gap-4 px-5.5 py-5 rounded-xl border border-destructive/35 bg-surface flex-wrap">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm font-bold text-destructive">
            <Icon name="xCircle" size={16} />
            <span>{t("ws.dangerZone")}</span>
          </div>
          <div className="text-xs text-muted-foreground">
            {isOwner ? t("ws.dangerOwnerDesc") : t("ws.dangerMemberDesc")}
          </div>
        </div>

        <div>
          {isOwner ? (
            workspaceCount <= 1 ? (
              <span className="inline-flex items-center gap-1.5 h-8.5 px-3.25 rounded-lg border border-border-strong bg-elevated text-muted-foreground text-xs font-semibold" title={t("ws.lastWorkspaceTitle")}>
                <Icon name="lock" size={13} />
                {t("ws.lastWorkspaceProtected")}
              </span>
            ) : (
              <Button
                variant="destructive"
                onClick={() => {
                  setActionError("");
                  setConfirmPassword("");
                  setActionModal({ type: "delete" });
                }}
              >
                <Icon name="trash" size={14} />
                {t("ws.deleteWorkspace")}
              </Button>
            )
          ) : (
            <Button
              variant="destructive"
              onClick={() => {
                setActionError("");
                setConfirmPassword("");
                setActionModal({ type: "leave" });
              }}
            >
              <Icon name="logout" size={14} />
              {t("ws.leaveWorkspace")}
            </Button>
          )}
        </div>
      </section>

      {/* Cloud Sync Push/Pull Controls (subtle, only when synced) */}
      {pro && isSynced && (
        <section className="flex items-center justify-between gap-3 px-4.5 py-3 rounded-[10px] border border-border bg-surface flex-wrap">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-foreground">{t("ws.e2eeSyncTitle")}</span>
            <span className="text-label text-muted-foreground font-mono">
              {`${t("ws.revision", { rev: workspace?.revision ?? 0 })}${workspace?.updatedAt ? ` · ${workspace.updatedAt}` : ""}`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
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
            </Button>
            <Button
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
            </Button>
          </div>
        </section>
      )}

      {/* Pending Incoming Invitations (only shown when non-empty) */}
      {pro && invitations.length > 0 && (
        <section className="rounded-xl border border-border bg-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border flex-wrap">
            <div className="flex items-center gap-2 text-sm font-bold text-foreground">
              <span>{t("ws.pendingInvitations")}</span>
              <span className="inline-flex items-center justify-center min-w-5.5 h-5 px-1.75 rounded-full bg-primary/16 text-primary border border-primary/25 text-label font-bold font-mono">{invitations.length}</span>
            </div>
          </div>
          <div className="flex flex-col">
            {invitations.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border last:border-b-0">
                <div>
                  <div className="text-ui font-semibold text-foreground">{inv.workspaceName}</div>
                  <div className="text-xs text-muted-foreground font-mono">
                    {t("ws.invitedBy", { name: inv.inviterName, role: formatRoleLabel(inv.role) })}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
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
                  </Button>
                  <Button
                    variant="secondary"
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
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Invite Member Modal */}
      <Dialog open={showInviteModal} onClose={() => setShowInviteModal(false)} className="max-w-115" ariaLabel={t("ws.inviteNewMember")}>
        <form onSubmit={handleInviteSubmit} className="flex flex-col min-h-0 flex-1">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Icon name="userPlus" size={16} />
              {t("ws.inviteNewMember")}
            </DialogTitle>
            <Button variant="ghost" size="icon" onClick={() => setShowInviteModal(false)} aria-label={t("common.close")}>
              <Icon name="x" size={16} />
            </Button>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {inviteError && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-destructive/40 bg-destructive/12 text-destructive">{inviteError}</div>}
            {inviteSuccess && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success">{inviteSuccess}</div>}

            <div className="space-y-1.5">
              <Label htmlFor="ws-invite-email">{t("ws.emailRequired")}</Label>
              <Input
                id="ws-invite-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="e.g. member@example.com"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ws-invite-role">{t("ws.workspaceRole")}</Label>
              <select id="ws-invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                <option value="admin">{t("ws.roleAdmin")}</option>
                <option value="member">{t("ws.roleMember")}</option>
                <option value="viewer">{t("ws.roleViewer")}</option>
              </select>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setShowInviteModal(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy === "invite" || !inviteEmail.trim()}>
              <Icon name="send" size={13} />
              {busy === "invite" ? t("ws.sending") : t("ws.sendInvitation")}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Rename Workspace Modal */}
      <Dialog open={showRenameModal} onClose={() => setShowRenameModal(false)} className="max-w-115" ariaLabel={t("ws.renameWorkspace")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!renameDraft.trim()) return;
            onRename(renameDraft.trim());
            setShowRenameModal(false);
          }}
          className="flex flex-col min-h-0 flex-1"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Icon name="edit" size={15} />
              {t("ws.renameWorkspace")}
            </DialogTitle>
            <Button variant="ghost" size="icon" onClick={() => setShowRenameModal(false)} aria-label={t("common.close")}>
              <Icon name="x" size={16} />
            </Button>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-1.5">
              <Label htmlFor="ws-rename-input">{t("ws.workspaceName")}</Label>
              <Input
                id="ws-rename-input"
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                placeholder="My Workspace"
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setShowRenameModal(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!renameDraft.trim()}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Delete / Leave / Remove Member Confirm Modal */}
      <Dialog open={Boolean(actionModal)} onClose={() => setActionModal(null)} className="max-w-115" ariaLabel={t("ws.deleteWorkspace")}>
        {actionModal && (
          <form onSubmit={handleConfirmAction} className="flex flex-col min-h-0 flex-1">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-destructive">
                <Icon name="xCircle" size={16} />
                {actionModal.type === "delete"
                  ? t("ws.deleteWorkspace")
                  : actionModal.type === "leave"
                  ? t("ws.leaveWorkspace")
                  : t("ws.removeMember")}
              </DialogTitle>
              <Button variant="ghost" size="icon" onClick={() => setActionModal(null)} aria-label={t("common.close")}>
                <Icon name="x" size={16} />
              </Button>
            </DialogHeader>
            <DialogBody className="space-y-3">
              {actionError && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-destructive/40 bg-destructive/12 text-destructive">{actionError}</div>}
              <p className="m-0 text-xs text-muted-foreground leading-relaxed">
                {actionModal.type === "delete"
                  ? t("ws.confirmDeleteDesc", { name: workspaceDisplayName })
                  : actionModal.type === "leave"
                  ? t("ws.confirmLeaveDesc", { name: workspaceDisplayName })
                  : t("ws.confirmRemoveDesc", { email: actionModal.member.email, name: workspaceDisplayName })}
              </p>
              {(actionModal.type === "delete" && isSynced) || actionModal.type === "leave" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="ws-confirm-pw">{t("ws.confirmPasswordLabel")}</Label>
                  <Input
                    id="ws-confirm-pw"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t("ws.confirmPasswordPlaceholder")}
                  />
                </div>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setActionModal(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="destructive" disabled={busy === "confirm"}>
                {busy === "confirm"
                  ? t("common.processing")
                  : actionModal.type === "delete"
                  ? t("ws.deletePermanently")
                  : actionModal.type === "leave"
                  ? t("ws.leaveWorkspace")
                  : t("ws.remove")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </Dialog>

      {workspace?.id && (
        <FolderHostAccessModal
          isOpen={!!accessMember}
          onClose={() => setAccessMember(null)}
          workspaceId={workspace.id}
          targetMember={accessMember}
          canManage={canManageMembers}
          onSaved={() => setAccessVersion((v) => v + 1)}
        />
      )}
        </div>
      </div>
    </div>
  );
}

export function SftpPage() {
  return (
    <div className="px-8 py-7 max-w-180 overflow-y-auto">
      <h1>SFTP</h1>
      <div className="card text-muted-foreground">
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

type TermInvoiceStatus = "paid" | "pending" | "cancelled" | "failed";

const TERM_ALL_STATUSES: { value: TermInvoiceStatus; labelKey: string; dotClass: string }[] = [
  { value: "paid", labelKey: "inv.status.paid", dotClass: "bg-success" },
  { value: "pending", labelKey: "inv.status.pending", dotClass: "bg-warning animate-pulse" },
  { value: "cancelled", labelKey: "inv.status.cancelled", dotClass: "bg-destructive" },
  { value: "failed", labelKey: "inv.status.failed", dotClass: "bg-destructive" },
];

export function InvoicesPage({
  session,
  workspaceName,
  refreshKey = 0,
  onOpenUpgrade,
  onUserUpdated,
}: {
  session: Session;
  workspaceName?: string;
  refreshKey?: number;
  onOpenUpgrade?: () => void;
  onUserUpdated?: (user: Session["user"]) => void;
}) {
  const { t } = useI18n();
  const pro = isProActive(session.user);
  const subEndMs = session.user.subscription_end_at ? Date.parse(session.user.subscription_end_at) : NaN;
  const planLower = (session.user.plan ?? "").trim().toLowerCase();
  const proExpired =
    !Number.isNaN(subEndMs) &&
    subEndMs <= Date.now() &&
    (planLower === "pro" || planLower === "team" || planLower === "enterprise");

  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedStatuses, setSelectedStatuses] = useState<TermInvoiceStatus[]>([]);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);

  // Detail & payment flow (matches koda-api InvoicesView)
  const [detail, setDetail] = useState<InvoiceItem | null>(null);
  const [paymentTx, setPaymentTx] = useState<PaymentTransaction | null>(null);
  const [loadingPayment, setLoadingPayment] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [copiedVA, setCopiedVA] = useState(false);
  const [detailMsg, setDetailMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const syncCurrentUser = useCallback(async () => {
    try {
      const fresh = await restoreSession();
      if (fresh?.user && onUserUpdated) {
        onUserUpdated(fresh.user);
      }
    } catch {
      // ignore silently
    }
  }, [onUserUpdated]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const statusesToSend =
      selectedStatuses.length === 0 || selectedStatuses.length === TERM_ALL_STATUSES.length
        ? []
        : selectedStatuses;
    try {
      const res = await listInvoices({
        product: "term",
        page,
        limit,
        statuses: statusesToSend,
        search: debouncedSearch,
      });
      const list = Array.isArray(res?.invoices) ? res.invoices : [];
      setItems(list);
      const resTotal = res?.total ?? list.length;
      setTotal(resTotal);
      setTotalPages(Math.max(1, res?.totalPages ?? Math.ceil(resTotal / limit)));
      if (!pro && list.some((inv) => (inv.status || "").toLowerCase() === "paid")) {
        void syncCurrentUser();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setItems([]);
      setTotal(0);
      setTotalPages(1);
    } finally {
      setLoading(false);
    }
  }, [page, limit, selectedStatuses, debouncedSearch, pro, syncCurrentUser]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleOpenInvoice = async (inv: InvoiceItem) => {
    setDetail(inv);
    setPaymentTx(null);
    setDetailMsg(null);
    setCopiedVA(false);

    if ((inv.status || "").toLowerCase() === "pending") {
      const defaultMethod = inv.paymentMethod || "BC";
      setLoadingPayment(true);
      try {
        const tx = await createPaymentTransaction(inv.id, defaultMethod);
        if (tx && tx.statusCode === "00") {
          setPaymentTx(tx);
        }
      } catch {
        // fallback to paymentUrl if available
      } finally {
        setLoadingPayment(false);
      }
    }
  };

  const handleCopyVA = (va: string) => {
    navigator.clipboard.writeText(va);
    setCopiedVA(true);
    setTimeout(() => setCopiedVA(false), 2500);
  };

  const handleCheckStatus = async () => {
    if (!detail?.id) return;
    setDetailBusy(true);
    setDetailMsg(null);
    try {
      const res = await checkPaymentStatus(detail.id);
      if (res?.isPaid) {
        setDetailMsg({ type: "success", text: t("upg.paymentSuccess") !== "upg.paymentSuccess" ? t("upg.paymentSuccess") : "Payment confirmed and subscription updated!" });
        setDetail((prev) => (prev ? { ...prev, status: "paid" } : null));
        void load();
        await syncCurrentUser();
      } else {
        setDetailMsg({
          type: "error",
          text: res?.statusMessage || `Payment status: ${res?.status || "pending"}`,
        });
      }
    } catch (e) {
      setDetailMsg({ type: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setDetailBusy(false);
    }
  };

  const handleCancelInvoice = async (invoiceId: string) => {
    if (!invoiceId || cancellingId) return;
    setCancellingId(invoiceId);
    setDetailMsg(null);
    try {
      await cancelInvoice(invoiceId);
      setItems((prev) => prev.map((inv) => (inv.id === invoiceId ? { ...inv, status: "cancelled" } : inv)));
      if (detail?.id === invoiceId) {
        setDetail((prev) => (prev ? { ...prev, status: "cancelled" } : null));
        setPaymentTx(null);
      }
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (detail?.id === invoiceId) {
        setDetailMsg({ type: "error", text: msg });
      } else {
        setError(msg);
      }
    } finally {
      setCancellingId(null);
    }
  };

  const handleToggleStatus = (status: TermInvoiceStatus) => {
    setSelectedStatuses((prev) => (prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]));
    setPage(1);
  };

  const handleToggleSelectAll = () => {
    if (selectedStatuses.length === TERM_ALL_STATUSES.length) {
      setSelectedStatuses([]);
    } else {
      setSelectedStatuses(TERM_ALL_STATUSES.map((s) => s.value));
    }
    setPage(1);
  };

  const isAllChecked = selectedStatuses.length === TERM_ALL_STATUSES.length;
  const isPartiallyChecked = selectedStatuses.length > 0 && selectedStatuses.length < TERM_ALL_STATUSES.length;

  const getDropdownButtonLabel = () => {
    if (selectedStatuses.length === 0 || selectedStatuses.length === TERM_ALL_STATUSES.length) {
      return `${t("inv.filterByStatus")}: ${t("inv.status.all")}`;
    }
    if (selectedStatuses.length === 1) {
      const match = TERM_ALL_STATUSES.find((s) => s.value === selectedStatuses[0]);
      return `${t("inv.filterByStatus")}: ${match ? t(match.labelKey) : selectedStatuses[0]}`;
    }
    return `${t("inv.filterByStatus")} (${selectedStatuses.length})`;
  };

  const safePage = Math.min(page, totalPages);
  const showingFrom = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const showingTo = Math.min(total, safePage * limit);

  const invStatusClass = (status: string) => {
    const s = status.toLowerCase();
    if (s === "paid") return "bg-success/16 text-success border border-success/30";
    if (s === "pending") return "bg-warning/16 text-warning border border-warning/30";
    return "bg-destructive/16 text-destructive border border-destructive/30";
  };

  return (
    <div className="px-8 py-7 overflow-y-auto w-full max-w-none flex flex-col gap-4.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 pb-3.5 border-b border-border">
        <div>
          <h1 className="m-0 text-lg font-bold text-foreground">{t("inv.title")}</h1>
          <div className="text-xs text-muted-foreground mt-0.75">
            {workspaceName
              ? t("inv.subtitleWorkspace", { name: workspaceName })
              : t("inv.subtitle")}
          </div>
        </div>
        <Button
          variant="secondary"
          disabled={loading}
          onClick={() => {
            void load();
            void syncCurrentUser();
          }}
        >
          <Icon name="refresh" size={14} /> {loading ? t("common.loading") : t("common.refresh")}
        </Button>
      </div>

      {/* Plan status banner (matches koda-api InvoicesView) */}
      <div className="flex items-center justify-between gap-4 px-5 py-4.5 rounded-xl border border-border bg-surface flex-wrap">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex items-center px-2.5 py-0.75 rounded-full text-label font-bold tracking-[0.04em] border ${
                pro
                  ? "bg-primary/20 text-primary border-primary/35"
                  : proExpired
                    ? "bg-destructive/15 text-destructive border-destructive/35"
                    : "bg-muted text-foreground border-border-strong"
              }`}
            >
              {pro
                ? t("inv.proPlan")
                : proExpired
                  ? t("settings.users.planProExpired")
                  : t("inv.freePlan")}
            </span>
            {session.user.subscription_end_at && (
              <span className="text-xs text-foreground">
                {proExpired ? "Expired on " : ""}
                {pro
                  ? t("inv.validUntil", { date: formatDateSlash(session.user.subscription_end_at) })
                  : formatDateSlash(session.user.subscription_end_at)}
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {pro
              ? t("inv.proDesc")
              : proExpired
                ? t("settings.users.proExpiredDesc")
                : t("inv.freeDesc")}
          </div>
        </div>
        <Button onClick={() => onOpenUpgrade?.()}>
          {pro
            ? t("settings.users.extendPro")
            : proExpired
              ? t("settings.users.renewPro")
              : t("settings.users.upgradeToPro")}
        </Button>
      </div>

      {/* Search & Multi-Select Status Filter bar */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px] flex items-center gap-2 h-9 px-3 rounded-lg border border-border bg-surface text-muted-foreground">
          <Icon name="search" size={15} />
          <input
            className="flex-1 bg-transparent border-0 outline-none text-foreground text-xs p-0 focus:border-0 focus:shadow-none"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("inv.searchPlaceholder")}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="bg-transparent border-0 p-0 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </div>

        <div className="relative shrink-0" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setIsDropdownOpen((prev) => !prev)}
            className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              isPartiallyChecked
                ? "bg-primary/10 border-primary/40 text-primary"
                : "bg-surface border-border text-foreground hover:bg-hover"
            }`}
          >
            <span>{getDropdownButtonLabel()}</span>
            {isPartiallyChecked && <span className="size-1.5 rounded-full bg-primary shrink-0" />}
            <Icon name="chevronRight" size={12} />
          </button>

          {isDropdownOpen && (
            <div className="absolute right-0 mt-1.5 w-52 bg-elevated border border-border rounded-xl shadow-xl z-30 py-2 divide-y divide-border">
              <div className="px-3 pb-2 flex items-center justify-between">
                <span className="text-label font-semibold text-muted-foreground uppercase tracking-wider">
                  {t("inv.filterByStatus")}
                </span>
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="bg-transparent border-0 p-0 text-label font-medium text-primary hover:underline cursor-pointer"
                >
                  {isAllChecked ? "Deselect All" : "Select All"}
                </button>
              </div>
              <div className="py-1.5 px-1 space-y-0.5">
                {TERM_ALL_STATUSES.map((st) => {
                  const checked = selectedStatuses.includes(st.value);
                  return (
                    <label
                      key={st.value}
                      className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-hover cursor-pointer text-xs select-none"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleStatus(st.value)}
                        className="size-3.5 rounded border-border accent-primary cursor-pointer"
                      />
                      <span className={`size-2 rounded-full ${st.dotClass} shrink-0`} />
                      <span className="flex-1 text-foreground font-medium capitalize">
                        {t(st.labelKey) !== st.labelKey ? t(st.labelKey) : st.value}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-[10px] border border-destructive/40 bg-destructive/12 text-destructive px-3.5 py-2.5 text-xs">{error}</div>
      )}

      {/* Table card */}
      <div className="rounded-xl border border-border bg-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.id")}</th>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.date")}</th>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.type")}</th>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.plan")}</th>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.amount")}</th>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.paymentMethod")}</th>
                <th className="text-left text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.status")}</th>
                <th className="text-right text-label font-semibold uppercase tracking-[0.04em] text-muted-foreground px-4 py-3 border-b border-border whitespace-nowrap">{t("inv.col.action")}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="text-center text-muted-foreground px-4 py-7 border-b border-border">{t("inv.loading")}</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center text-muted-foreground px-4 py-7 border-b border-border">{t("inv.empty")}</td>
                </tr>
              ) : (
                items.map((inv) => {
                  const totalAmt = inv.amount > 0 ? inv.amount : inv.price;
                  const typeLabel = inv.type
                    ? inv.type.charAt(0).toUpperCase() + inv.type.slice(1).toLowerCase()
                    : "-";
                  const isPending = inv.status.toLowerCase() === "pending";
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => void handleOpenInvoice(inv)}
                      className="hover:bg-hover/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap font-mono text-xs font-semibold text-foreground">{inv.id}</td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap text-muted-foreground text-xs">{formatInvoiceDateTime(inv.createdAt)}</td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap font-semibold text-foreground">{typeLabel}</td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap text-muted-foreground text-xs">
                        <div>{formatPlanLabel(inv)}</div>
                        {inv.voucherCode && (
                          <div className="text-2xs text-success font-mono mt-0.5">
                            {t("inv.voucher")}: {inv.voucherCode}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap font-mono font-semibold text-foreground">{formatIDR(totalAmt)}</td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap font-semibold text-foreground">{inv.paymentMethod || "-"}</td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-full text-label font-semibold ${invStatusClass(inv.status)}`}>
                          <span className="size-1.5 rounded-full bg-current" />
                          {t(`inv.status.${inv.status.toLowerCase()}`) !== `inv.status.${inv.status.toLowerCase()}`
                            ? t(`inv.status.${inv.status.toLowerCase()}`)
                            : formatStatusLabel(inv.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 border-b border-border align-middle whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isPending && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              disabled={cancellingId === inv.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleCancelInvoice(inv.id);
                              }}
                            >
                              {cancellingId === inv.id ? "..." : t("common.cancel")}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-primary hover:text-primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleOpenInvoice(inv);
                            }}
                          >
                            {isPending ? t("inv.payNow") : t("inv.viewDetails")} <Icon name="chevronRight" size={12} />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination footer (5 / 10 / 20 / 50) */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-muted-foreground flex-wrap">
          <div className="flex items-center gap-3.5">
            <span>
              {t("inv.showing", { from: showingFrom, to: showingTo, total })}
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span>{t("inv.perPage")}</span>
              <select
                className="h-6.5 px-2 rounded-md border border-border bg-elevated text-foreground text-xs"
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value) || 10);
                  setPage(1);
                }}
              >
                <option value={5}>5</option>
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="secondary" size="icon" className="size-7" disabled={safePage <= 1 || loading} onClick={() => setPage(1)} title={t("inv.firstPage")}>
              «
            </Button>
            <Button variant="secondary" size="icon" className="size-7" disabled={safePage <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))} title={t("inv.prevPage")}>
              ‹
            </Button>
            <span className="h-7 px-2.5 inline-flex items-center rounded-md border border-border bg-elevated text-foreground text-label font-mono">
              {t("inv.pageOf", { page: safePage, total: totalPages })}
            </span>
            <Button variant="secondary" size="icon" className="size-7" disabled={safePage >= totalPages || loading} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} title={t("inv.nextPage")}>
              ›
            </Button>
            <Button variant="secondary" size="icon" className="size-7" disabled={safePage >= totalPages || loading} onClick={() => setPage(totalPages)} title={t("inv.lastPage")}>
              »
            </Button>
          </div>
        </div>
      </div>

      {/* Invoice detail & payment modal */}
      <Dialog open={Boolean(detail)} onClose={() => { setDetail(null); setPaymentTx(null); setDetailMsg(null); }} className="max-w-160" ariaLabel={t("inv.detailTitle")}>
        {detail && (
          <>
            <DialogHeader>
              <DialogTitle>{t("inv.detailTitle")}</DialogTitle>
              <Button variant="ghost" size="icon" onClick={() => { setDetail(null); setPaymentTx(null); setDetailMsg(null); }} aria-label={t("common.close")}>
                <Icon name="x" size={16} />
              </Button>
            </DialogHeader>
            <DialogBody className="space-y-4">
              {detailMsg && (
                <div
                  className={`rounded-[10px] border px-3.5 py-2.5 text-xs ${
                    detailMsg.type === "success"
                      ? "border-success/35 bg-success/12 text-success"
                      : "border-destructive/40 bg-destructive/12 text-destructive"
                  }`}
                >
                  {detailMsg.text}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs p-3.5 rounded-xl border border-border bg-surface-alt">
                <div className="flex flex-col gap-0.5">
                  <span className="text-label text-muted-foreground">{t("inv.col.id")}</span>
                  <span className="font-mono text-foreground break-all">{detail.id}</span>
                </div>
                <div className="flex flex-col gap-0.5 items-start">
                  <span className="text-label text-muted-foreground">{t("inv.col.status")}</span>
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-full text-label font-semibold ${invStatusClass(detail.status)}`}>
                    <span className="size-1.5 rounded-full bg-current" />
                    {t(`inv.status.${detail.status.toLowerCase()}`) !== `inv.status.${detail.status.toLowerCase()}`
                      ? t(`inv.status.${detail.status.toLowerCase()}`)
                      : formatStatusLabel(detail.status)}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-label text-muted-foreground">{t("inv.col.amount")}</span>
                  <span className="font-mono font-bold text-primary">{formatIDR(detail.amount > 0 ? detail.amount : detail.price)}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-label text-muted-foreground">{t("inv.col.type")}</span>
                  <span className="text-foreground capitalize">{detail.type || "-"}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-label text-muted-foreground">{t("inv.col.plan")}</span>
                  <span className="text-foreground">{formatPlanLabel(detail)}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-label text-muted-foreground">{t("inv.col.paymentMethod")}</span>
                  <span className="text-foreground">{detail.paymentMethod || "-"}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-label text-muted-foreground">{t("inv.createdAt")}</span>
                  <span className="text-foreground">{formatInvoiceDateTime(detail.createdAt)}</span>
                </div>
                {detail.paidAt && (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-label text-muted-foreground">{t("inv.paidAt")}</span>
                    <span className="text-foreground">{formatInvoiceDateTime(detail.paidAt)}</span>
                  </div>
                )}
                {detail.voucherCode && (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-label text-muted-foreground">{t("inv.voucher")}</span>
                    <span className="font-mono text-success">{detail.voucherCode}</span>
                  </div>
                )}
              </div>

              {detail.status.toLowerCase() === "pending" && (
                <div className="p-4 rounded-xl border border-border bg-surface-alt space-y-3.5">
                  {loadingPayment ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      {t("inv.loading")}
                    </div>
                  ) : (
                    <>
                      {paymentTx?.vaNumber && (
                        <div className="space-y-1.5">
                          <span className="text-label font-semibold text-foreground uppercase tracking-wider block">
                            Virtual Account Number
                          </span>
                          <div className="flex items-center justify-between p-3.5 rounded-xl bg-background border border-primary/40">
                            <span className="text-lg font-mono font-black text-foreground tracking-wider">
                              {paymentTx.vaNumber}
                            </span>
                            <Button size="sm" onClick={() => handleCopyVA(paymentTx.vaNumber)}>
                              {copiedVA ? "Copied!" : "Copy"}
                            </Button>
                          </div>
                        </div>
                      )}

                      {paymentTx?.qrString && (
                        <div className="space-y-2 text-center p-3.5 rounded-xl bg-background border border-border">
                          <span className="block text-label font-semibold text-foreground uppercase tracking-wider">
                            Scan QRIS to Pay
                          </span>
                          <QrCodeImage qrString={paymentTx.qrString} />
                        </div>
                      )}

                      {(paymentTx?.paymentUrl || detail.paymentUrl) && (
                        <Button
                          variant="secondary"
                          className="w-full"
                          onClick={() => void openDownloadURL("", paymentTx?.paymentUrl || detail.paymentUrl)}
                        >
                          {t("inv.payNow")}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}
            </DialogBody>
            <DialogFooter>
              {detail.status.toLowerCase() === "pending" && (
                <>
                  <Button
                    variant="secondary"
                    disabled={cancellingId === detail.id}
                    onClick={() => void handleCancelInvoice(detail.id)}
                  >
                    {t("upg.cancelInvoice") !== "upg.cancelInvoice" ? t("upg.cancelInvoice") : "Cancel Invoice"}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={detailBusy}
                    onClick={() => void handleCheckStatus()}
                  >
                    {t("upg.checkStatus") !== "upg.checkStatus" ? t("upg.checkStatus") : "Check Status"}
                  </Button>
                </>
              )}
              <Button
                onClick={() => {
                  setDetail(null);
                  setPaymentTx(null);
                  setDetailMsg(null);
                }}
              >
                {t("common.close")}
              </Button>
            </DialogFooter>
          </>
        )}
      </Dialog>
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
    <div className="flex flex-col h-full overflow-hidden">
      <header className="flex flex-col items-stretch gap-2.5 px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4 md:px-6 md:py-3.5 border-b border-border bg-surface shrink-0">
        <div className="flex items-center gap-3">
          <div className="size-8.5 rounded-[9px] bg-primary/15 text-primary flex items-center justify-center shrink-0">
            <Icon name="help" size={18} />
          </div>
          <div>
            <h1 className="m-0 text-sm font-bold text-foreground">{t("help.title")}</h1>
            <p className="m-0 mt-0.5 text-xs text-muted-foreground">{t("help.subtitle")}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] border border-border bg-elevated w-full md:w-60 text-muted-foreground">
          <Icon name="search" size={14} />
          <input
            className="border-0 bg-transparent outline-none text-foreground text-xs w-full p-0 focus:border-0 focus:shadow-none"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("help.searchPlaceholder")}
          />
          {searchQuery && (
            <button
              type="button"
              className="border-0 bg-transparent text-muted-foreground cursor-pointer p-0 flex hover:text-foreground"
              onClick={() => setSearchQuery("")}
              aria-label={t("common.clearSearch")}
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        <aside className="w-full flex flex-row overflow-x-auto overflow-y-hidden border-r-0 border-b border-border px-3 py-2 gap-1.5 md:w-55 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:p-3 md:gap-1 bg-surface shrink-0">
          {HELP_TABS.map((tab) => {
            const active = !q && activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`flex items-center gap-2.5 px-3 py-2.25 rounded-[10px] border text-xs cursor-pointer text-left whitespace-nowrap shrink-0 md:w-full transition-colors ${
                  active
                    ? "bg-primary/15 text-primary border-primary font-semibold"
                    : "bg-transparent text-muted-foreground border-transparent font-medium hover:bg-elevated hover:text-foreground"
                }`}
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

        <main className="flex-1 min-h-0 w-full overflow-y-auto px-4 pt-3.5 pb-6 md:p-6">
          <div className="w-full md:max-w-[740px] md:mx-auto flex flex-col gap-4">
            {q && (
              <div className="text-xs text-muted-foreground">
                {t("help.resultsCount", { count: filteredTopics.length, query: searchQuery })}
              </div>
            )}

            {filteredTopics.length === 0 ? (
              <div className="border border-border rounded-[14px] bg-surface px-5 py-9 text-center flex flex-col gap-1.5">
                <div className="font-semibold">{t("help.emptyTitle")}</div>
                <div className="text-muted-foreground">{t("help.emptySub")}</div>
              </div>
            ) : (
              filteredTopics.map((topic) => (
                <section key={topic.id} className="border border-border rounded-[14px] bg-surface px-4 py-3.5 md:px-5 md:py-4.5 flex flex-col gap-2.5">
                  <h2 className="m-0 text-sm font-bold text-foreground">{topic.title}</h2>
                  <p className="m-0 text-xs leading-relaxed text-muted-foreground">{topic.summary}</p>

                  {topic.bullets && topic.bullets.length > 0 && (
                    <ul className="list-none m-0 p-0 flex flex-col gap-1.75">
                      {topic.bullets.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs leading-normal text-foreground">
                          <span className="mt-0.75 text-primary flex shrink-0"><Icon name="chevronRight" size={13} /></span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {topic.code && (
                    <pre className="m-0 px-3 py-2.5 rounded-[10px] border border-border bg-elevated font-mono text-xs text-foreground overflow-x-auto">{topic.code}</pre>
                  )}

                  {topic.id === "faq-shortcuts" && (
                    <div className="border border-border rounded-[10px] overflow-hidden bg-elevated">
                      {shortcuts.map((s) => (
                        <div key={s.label} className="flex items-center justify-between gap-4 px-3 py-2.25 text-xs border-b border-border last:border-b-0">
                          <span className="text-muted-foreground">{s.label}</span>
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
