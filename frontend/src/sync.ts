import { callService } from "./lib/wails";
import type { SyncResult, TeamMember, User, Workspace, WorkspaceInvitation, WorkspaceTeams } from "./types";

const SYNC = "github.com/kodahq-cloud/term/internal/sync.Service";

export function isProActive(user: User): boolean {
  const plan = (user.plan ?? "").trim().toLowerCase();
  if (plan !== "pro" && plan !== "team" && plan !== "enterprise") return false;
  if (!user.subscription_end_at) return true;
  const end = Date.parse(user.subscription_end_at);
  return Number.isNaN(end) || end > Date.now();
}

export async function pushWorkspace(workspaceId: string): Promise<SyncResult> {
  return await callService<SyncResult>(`${SYNC}.PushWorkspace`, workspaceId);
}

export async function pullWorkspace(workspaceId: string): Promise<SyncResult> {
  return await callService<SyncResult>(`${SYNC}.PullWorkspace`, workspaceId);
}

export async function syncWorkspaces(): Promise<Workspace[]> {
  return (await callService<Workspace[]>(`${SYNC}.SyncWorkspaces`)) ?? [];
}

export async function createCloudWorkspace(name: string): Promise<Workspace> {
  return await callService<Workspace>(`${SYNC}.CreateCloudWorkspace`, name);
}

export async function getTeams(workspaceId: string): Promise<WorkspaceTeams> {
  return await callService<WorkspaceTeams>(`${SYNC}.GetTeams`, workspaceId);
}

export async function inviteMember(workspaceId: string, email: string, role: string): Promise<TeamMember> {
  return await callService<TeamMember>(`${SYNC}.InviteMember`, workspaceId, email, role);
}

export async function resendInvitation(workspaceId: string, targetUserId: string): Promise<void> {
  await callService<void>(`${SYNC}.ResendInvitation`, workspaceId, targetUserId);
}

export async function revokeInvitation(workspaceId: string, targetUserId: string): Promise<void> {
  await callService<void>(`${SYNC}.RevokeInvitation`, workspaceId, targetUserId);
}

export async function removeMember(workspaceId: string, targetUserId: string): Promise<void> {
  await callService<void>(`${SYNC}.RemoveMember`, workspaceId, targetUserId);
}

export async function listInvitations(): Promise<WorkspaceInvitation[]> {
  return (await callService<WorkspaceInvitation[]>(`${SYNC}.ListInvitations`)) ?? [];
}

export async function acceptInvitation(invitationId: string, dekEncrypted: string): Promise<Workspace> {
  return await callService<Workspace>(`${SYNC}.AcceptInvitation`, invitationId, dekEncrypted);
}

export async function rejectInvitation(invitationId: string): Promise<void> {
  await callService<void>(`${SYNC}.RejectInvitation`, invitationId);
}

export async function deleteCloudWorkspace(workspaceId: string, password: string): Promise<void> {
  await callService<void>(`${SYNC}.DeleteWorkspace`, workspaceId, password);
}

export async function leaveCloudWorkspace(workspaceId: string, password: string): Promise<void> {
  await callService<void>(`${SYNC}.LeaveWorkspace`, workspaceId, password);
}

export async function updateCloudWorkspace(workspaceId: string, name: string): Promise<void> {
  await callService<void>(`${SYNC}.UpdateWorkspace`, workspaceId, name);
}

export interface ResourceAccessItem {
  resource_type: string;
  resource_id: string;
  has_access: boolean;
  role: string;
}

export interface UserResourceAccessResult {
  items: ResourceAccessItem[];
  can_manage: boolean;
}

export async function getUserResourceAccess(
  workspaceId: string,
  targetUserId: string,
  resourceType = ""
): Promise<UserResourceAccessResult> {
  return callService<UserResourceAccessResult>(`${SYNC}.GetUserResourceAccess`, workspaceId, targetUserId, resourceType);
}

export async function setUserResourceAccess(
  workspaceId: string,
  targetUserId: string,
  items: ResourceAccessItem[]
): Promise<ResourceAccessItem[]> {
  return callService<ResourceAccessItem[]>(`${SYNC}.SetUserResourceAccess`, workspaceId, targetUserId, items);
}
