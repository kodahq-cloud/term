import { useCallback, useEffect, useState } from "react";
import {
  acceptInvitation,
  createCloudWorkspace,
  getTeams,
  inviteMember,
  isProActive,
  listInvitations,
  pullWorkspace,
  pushWorkspace,
  rejectInvitation,
  removeMember,
  resendInvitation,
  revokeInvitation,
  syncWorkspaces,
} from "../sync";
import type { Session, Workspace, WorkspaceInvitation, WorkspaceTeams } from "../types";

export function WorkspacePage({
  workspace,
  session,
  onRename,
  onRefreshWorkspaces,
  onSelectWorkspace,
}: {
  workspace?: Workspace;
  session: Session;
  onRename: (name: string) => void;
  onRefreshWorkspaces: () => Promise<Workspace[]>;
  onSelectWorkspace: (id: string) => void;
}) {
  const pro = isProActive(session.user);
  const [name, setName] = useState(workspace?.name ?? "");
  const [teams, setTeams] = useState<WorkspaceTeams | null>(null);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [cloudWsName, setCloudWsName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  useEffect(() => {
    setName(workspace?.name ?? "");
  }, [workspace?.name]);

  const loadCloudData = useCallback(async () => {
    if (!pro) return;
    try {
      const invs = await listInvitations();
      setInvitations(invs);
    } catch {
      // ignore if offline
    }
    if (workspace?.isSynced) {
      try {
        const t = await getTeams(workspace.id);
        setTeams(t);
      } catch {
        setTeams(null);
      }
    } else {
      setTeams(null);
    }
  }, [pro, workspace?.id, workspace?.isSynced]);

  useEffect(() => {
    loadCloudData();
  }, [loadCloudData]);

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

  return (
    <div className="page">
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <h1 style={{ margin: 0 }}>Workspace</h1>
        <span className={`plan-badge ${pro ? "pro" : "free"}`}>{pro ? "PRO" : "FREE"}</span>
        {workspace?.isSynced && <span className="pill online"><span className="dot connected" /> Synced</span>}
      </div>

      {statusMsg && <div className="card" style={{ borderColor: "var(--accent, #F59E0B)", padding: "10px 14px" }}>{statusMsg}</div>}
      {errorMsg && <div className="card" style={{ borderColor: "#ef4444", color: "#fca5a5", padding: "10px 14px" }}>{errorMsg}</div>}

      <div className="card">
        <div className="field">
          <label>Workspace name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn primary" disabled={!name.trim() || name === workspace?.name} onClick={() => onRename(name.trim())}>
          Save
        </button>
      </div>

      <div className="card">
        <div className="strong">Owner</div>
        <div className="muted mono">{`${session.user.name} · ${session.user.email}`}</div>
      </div>

      {!pro ? (
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="strong">Local-only mode (E2EE)</div>
          <div className="muted">
            All hosts, folders, keychain secrets, and SSH/SFTP features are available locally and encrypted on this device with your workspace key.
          </div>
          <div className="muted">
            Upgrade to <b>Koda Pro</b> (unified plan for Koda API, Koda DB, and Koda Term) to enable encrypted cloud sync, invite team members, and join shared workspaces.
          </div>
        </div>
      ) : (
        <>
          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div>
                <div className="strong">Cloud Sync (E2EE)</div>
                <div className="muted mono" style={{ fontSize: 12 }}>
                  {workspace?.isSynced
                    ? `Revision ${workspace.revision ?? 0}${workspace.updatedAt ? ` · ${workspace.updatedAt}` : ""}`
                    : "This workspace is local-only until created or linked as a cloud workspace."}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn"
                  disabled={!!busy}
                  onClick={() =>
                    runAction("sync-list", async () => {
                      await syncWorkspaces();
                      await onRefreshWorkspaces();
                      await loadCloudData();
                      setStatusMsg("Workspace list synced from server.");
                    })
                  }
                >
                  {busy === "sync-list" ? "Syncing..." : "Sync Workspaces"}
                </button>
                {workspace?.isSynced && (
                  <>
                    <button
                      className="btn"
                      disabled={!!busy}
                      onClick={() =>
                        runAction("pull", async () => {
                          const r = await pullWorkspace(workspace.id);
                          await onRefreshWorkspaces();
                          setStatusMsg(r.pulled ? `Pulled revision ${r.revision}.` : "No remote snapshot yet.");
                        })
                      }
                    >
                      {busy === "pull" ? "Pulling..." : "Pull"}
                    </button>
                    <button
                      className="btn primary"
                      disabled={!!busy}
                      onClick={() =>
                        runAction("push", async () => {
                          const r = await pushWorkspace(workspace.id);
                          await onRefreshWorkspaces();
                          setStatusMsg(`Pushed encrypted snapshot (rev ${r.revision}).`);
                        })
                      }
                    >
                      {busy === "push" ? "Pushing..." : "Push"}
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="sep" />
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                style={{ flex: 1 }}
                placeholder="New cloud workspace name"
                value={cloudWsName}
                onChange={(e) => setCloudWsName(e.target.value)}
              />
              <button
                className="btn primary"
                disabled={!!busy || !cloudWsName.trim()}
                onClick={() =>
                  runAction("create-cloud", async () => {
                    const ws = await createCloudWorkspace(cloudWsName.trim());
                    setCloudWsName("");
                    await onRefreshWorkspaces();
                    onSelectWorkspace(ws.id);
                    setStatusMsg(`Created cloud workspace "${ws.name}".`);
                  })
                }
              >
                {busy === "create-cloud" ? "Creating..." : "Create Cloud Workspace"}
              </button>
            </div>
          </div>

          {workspace?.isSynced && (
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div className="strong">Team Members</div>
                {teams && (
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    {`${teams.seatsUsed}/${teams.seatsLimit} seats`}
                  </span>
                )}
              </div>

              <div style={{ display: "flex", gap: 8 }}>
                <input
                  style={{ flex: 1 }}
                  type="email"
                  placeholder="teammate@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                />
                <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  className="btn primary"
                  disabled={!!busy || !inviteEmail.trim()}
                  onClick={() =>
                    runAction("invite", async () => {
                      await inviteMember(workspace.id, inviteEmail.trim(), inviteRole);
                      setInviteEmail("");
                      await loadCloudData();
                      setStatusMsg("Invitation sent.");
                    })
                  }
                >
                  {busy === "invite" ? "Inviting..." : "Invite"}
                </button>
              </div>

              {teams && teams.members.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {teams.members.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        border: "1px solid var(--border, #1f2937)",
                        borderRadius: 6,
                      }}
                    >
                      <div>
                        <div className="strong">{m.name || m.email}</div>
                        <div className="muted mono" style={{ fontSize: 12 }}>
                          {`${m.email} · ${m.role} · ${m.status}`}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {m.status !== "active" ? (
                          <>
                            <button
                              className="btn"
                              disabled={!!busy}
                              onClick={() =>
                                runAction(`resend-${m.userId}`, async () => {
                                  await resendInvitation(workspace.id, m.userId);
                                  setStatusMsg(`Resent invitation to ${m.email}.`);
                                })
                              }
                            >
                              Resend
                            </button>
                            <button
                              className="btn"
                              disabled={!!busy}
                              onClick={() =>
                                runAction(`revoke-${m.userId}`, async () => {
                                  await revokeInvitation(workspace.id, m.userId);
                                  await loadCloudData();
                                  setStatusMsg(`Revoked invitation for ${m.email}.`);
                                })
                              }
                            >
                              Revoke
                            </button>
                          </>
                        ) : (
                          m.role !== "owner" && (
                            <button
                              className="btn"
                              disabled={!!busy}
                              onClick={() =>
                                runAction(`remove-${m.userId}`, async () => {
                                  await removeMember(workspace.id, m.userId);
                                  await loadCloudData();
                                  setStatusMsg(`Removed ${m.email}.`);
                                })
                              }
                            >
                              Remove
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted">No team members loaded yet.</div>
              )}
            </div>
          )}

          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="strong">Invitations</div>
            {invitations.length === 0 ? (
              <div className="muted">No pending workspace invitations.</div>
            ) : (
              invitations.map((inv) => (
                <div
                  key={inv.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 10px",
                    border: "1px solid var(--border, #1f2937)",
                    borderRadius: 6,
                  }}
                >
                  <div>
                    <div className="strong">{inv.workspaceName}</div>
                    <div className="muted mono" style={{ fontSize: 12 }}>
                      {`Invited by ${inv.inviterName} · ${inv.role}`}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className="btn primary"
                      disabled={!!busy}
                      onClick={() =>
                        runAction(`accept-${inv.id}`, async () => {
                          const ws = await acceptInvitation(inv.id, inv.dekEncrypted ?? "");
                          await onRefreshWorkspaces();
                          await loadCloudData();
                          onSelectWorkspace(ws.id);
                          setStatusMsg(`Joined "${ws.name}".`);
                        })
                      }
                    >
                      Accept
                    </button>
                    <button
                      className="btn"
                      disabled={!!busy}
                      onClick={() =>
                        runAction(`reject-${inv.id}`, async () => {
                          await rejectInvitation(inv.id);
                          await loadCloudData();
                          setStatusMsg("Invitation rejected.");
                        })
                      }
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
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

export function InvoicesPage() {
  return (
    <div className="page">
      <h1>Invoices</h1>
      <div className="card muted">No invoices yet.</div>
    </div>
  );
}

export function HelpPage() {
  const isMac = navigator.userAgent.includes("Mac");
  const mod = isMac ? "Cmd" : "Ctrl";
  return (
    <div className="page">
      <h1>Help</h1>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="strong">Keyboard shortcuts</div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span className="muted">Open snippets palette</span>
          <kbd>{mod}+P</kbd>
        </div>
      </div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="strong">Quick connect</div>
        <div className="muted">
          Type <kbd>ssh user@hostname -p port</kbd> in the Hosts search bar and press <kbd>Enter</kbd> to connect directly.
        </div>
      </div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="strong">SFTP panes</div>
        <div className="muted">
          Drag the divider between left and right panes to resize. Double-click the divider to reset to 50/50.
        </div>
      </div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="strong">Support</div>
        <div className="muted mono">kodahq.cloud</div>
      </div>
    </div>
  );
}
