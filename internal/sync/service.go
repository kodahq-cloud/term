package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	gosync "sync"
	"time"

	"github.com/kodahq-cloud/core/autosync"
	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
	kodatermv1 "github.com/kodahq-cloud/proto/gen/go/koda-term/v1"
	"github.com/kodahq-cloud/term/internal/auth"
	"github.com/kodahq-cloud/term/internal/crypto"
	"github.com/kodahq-cloud/term/internal/store"
)

type Service struct {
	store      *store.Service
	emit       func(name string, data any)
	syncMu     gosync.Mutex
	syncWorker *autosync.Worker
}

func NewService(storeSvc *store.Service) *Service {
	return &Service{store: storeSvc}
}

func (s *Service) SetEmitter(fn func(name string, data any)) {
	s.syncMu.Lock()
	s.emit = fn
	s.syncMu.Unlock()
}

type SyncResult struct {
	WorkspaceID string `json:"workspaceId"`
	Revision    int64  `json:"revision"`
	UpdatedAt   string `json:"updatedAt"`
	Pulled      bool   `json:"pulled,omitempty"`
}

type TeamMember struct {
	ID            string `json:"id"`
	UserID        string `json:"userId"`
	Name          string `json:"name"`
	Email         string `json:"email"`
	Role          string `json:"role"`
	Status        string `json:"status"`
	ExpiresAtUnix int64  `json:"expiresAtUnix,omitempty"`
	IsExpired     bool   `json:"isExpired,omitempty"`
}

type WorkspaceTeams struct {
	WorkspaceID   string       `json:"workspaceId"`
	WorkspaceName string       `json:"workspaceName"`
	SeatsLimit    int32        `json:"seatsLimit"`
	SeatsUsed     int32        `json:"seatsUsed"`
	IsExpired     bool         `json:"isExpired"`
	Members       []TeamMember `json:"members"`
}

type WorkspaceInvitation struct {
	ID            string `json:"id"`
	WorkspaceID   string `json:"workspaceId"`
	WorkspaceName string `json:"workspaceName"`
	InviterName   string `json:"inviterName"`
	Role          string `json:"role"`
	DEKEncrypted  string `json:"dekEncrypted,omitempty"`
	InviteKey     string `json:"inviteKey,omitempty"`
	CreatedAt     string `json:"createdAt"`
	ExpiresAtUnix int64  `json:"expiresAtUnix,omitempty"`
	IsExpired     bool   `json:"isExpired,omitempty"`
}

type workspaceSnapshot struct {
	Folders       []store.Folder       `json:"folders"`
	Hosts         []store.Host         `json:"hosts"`
	KeychainItems []store.KeychainItem `json:"keychainItems"`
}

func requireSession() (email, token string, err error) {
	email, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return "", "", errors.New("please sign in first")
	}
	return email, token, nil
}

func roleToProto(role string) kodaapiv1.WorkspaceRole {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "owner":
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_OWNER
	case "admin":
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_ADMIN
	case "viewer":
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_VIEWER
	default:
		return kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_MEMBER
	}
}

func roleFromProto(role kodaapiv1.WorkspaceRole) string {
	switch role {
	case kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_OWNER:
		return "owner"
	case kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_ADMIN:
		return "admin"
	case kodaapiv1.WorkspaceRole_WORKSPACE_ROLE_VIEWER:
		return "viewer"
	default:
		return "member"
	}
}

func (s *Service) ensureWorkspaceDEK(email string, ws *store.Workspace) ([]byte, error) {
	if dek, err := crypto.GetLocalDEK(ws.ID); err == nil {
		return dek, nil
	}
	if ws.DEKEncrypted != "" && email != "" {
		if _, priv, err := crypto.GetOrCreateUserKeyPair(email); err == nil {
			if dek, err := crypto.DecryptDEKWithPrivateKey(ws.DEKEncrypted, priv); err == nil {
				_ = crypto.SetLocalDEK(ws.ID, dek)
				return dek, nil
			}
		}
	}
	return crypto.GetOrCreateLocalDEK(ws.ID)
}

// PushWorkspace encrypts folders, hosts, and keychain items with the workspace DEK
// and pushes the snapshot to the Koda Term sync service (Pro unified plan).
func (s *Service) PushWorkspace(workspaceID string) (*SyncResult, error) {
	email, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	ws, err := s.store.GetWorkspaceByID(workspaceID)
	if err != nil {
		return nil, fmt.Errorf("workspace not found: %w", err)
	}
	dek, err := s.ensureWorkspaceDEK(email, ws)
	if err != nil {
		return nil, fmt.Errorf("resolve workspace encryption key: %w", err)
	}

	folders, err := s.store.ListFolders(workspaceID)
	if err != nil {
		return nil, err
	}
	hosts, err := s.store.ListHosts(workspaceID)
	if err != nil {
		return nil, err
	}
	keychain, err := s.store.ListKeychainItems(workspaceID)
	if err != nil {
		return nil, err
	}

	raw, err := json.Marshal(workspaceSnapshot{
		Folders:       folders,
		Hosts:         hosts,
		KeychainItems: keychain,
	})
	if err != nil {
		return nil, err
	}
	encrypted, err := crypto.EncryptWithDEK(dek, string(raw))
	if err != nil {
		return nil, fmt.Errorf("encrypt workspace snapshot: %w", err)
	}

	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 20*time.Second)
	defer cancel()

	client := kodatermv1.NewKodaTermSyncServiceClient(conn)
	resp, err := client.PushWorkspaceSnapshot(ctx, &kodatermv1.PushWorkspaceSnapshotRequest{
		WorkspaceId:      workspaceID,
		EncryptedPayload: encrypted,
		BaseRevision:     ws.Revision,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	if err := s.store.UpdateWorkspaceSyncState(workspaceID, true, resp.GetRevision(), resp.GetUpdatedAt(), ws.DEKEncrypted); err != nil {
		return nil, err
	}
	return &SyncResult{
		WorkspaceID: workspaceID,
		Revision:    resp.GetRevision(),
		UpdatedAt:   resp.GetUpdatedAt(),
	}, nil
}

// PullWorkspace fetches the encrypted workspace snapshot from the server, decrypts it
// with the workspace DEK, and replaces local workspace data atomically.
func (s *Service) PullWorkspace(workspaceID string) (*SyncResult, error) {
	email, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	ws, err := s.store.GetWorkspaceByID(workspaceID)
	if err != nil {
		return nil, fmt.Errorf("workspace not found: %w", err)
	}

	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 20*time.Second)
	defer cancel()

	client := kodatermv1.NewKodaTermSyncServiceClient(conn)
	resp, err := client.PullWorkspaceSnapshot(ctx, &kodatermv1.PullWorkspaceSnapshotRequest{
		WorkspaceId: workspaceID,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	if resp.GetEncryptedPayload() == "" {
		return &SyncResult{
			WorkspaceID: workspaceID,
			Revision:    resp.GetRevision(),
			UpdatedAt:   resp.GetUpdatedAt(),
			Pulled:      false,
		}, nil
	}

	dek, err := s.ensureWorkspaceDEK(email, ws)
	if err != nil {
		return nil, fmt.Errorf("resolve workspace encryption key: %w", err)
	}
	plain, err := crypto.DecryptWithDEK(dek, resp.GetEncryptedPayload())
	if err != nil {
		return nil, fmt.Errorf("decrypt workspace snapshot: %w", err)
	}

	var snap workspaceSnapshot
	if err := json.Unmarshal([]byte(plain), &snap); err != nil {
		return nil, fmt.Errorf("decode workspace snapshot: %w", err)
	}
	if err := s.store.ReplaceWorkspaceSnapshot(workspaceID, snap.Folders, snap.Hosts, snap.KeychainItems); err != nil {
		return nil, err
	}
	if err := s.store.UpdateWorkspaceSyncState(workspaceID, true, resp.GetRevision(), resp.GetUpdatedAt(), ws.DEKEncrypted); err != nil {
		return nil, err
	}
	return &SyncResult{
		WorkspaceID: workspaceID,
		Revision:    resp.GetRevision(),
		UpdatedAt:   resp.GetUpdatedAt(),
		Pulled:      true,
	}, nil
}

// SyncWorkspaces pulls the user's cloud workspaces from WorkspaceService and caches their DEKs locally.
func (s *Service) SyncWorkspaces() ([]store.Workspace, error) {
	email, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := kodaapiv1.NewWorkspaceServiceClient(conn)
	resp, err := client.PullWorkspaces(ctx, &kodaapiv1.PullWorkspacesRequest{})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	_, privPEM, _ := crypto.GetOrCreateUserKeyPair(email)
	for _, remote := range resp.GetWorkspaces() {
		if remote.GetDeletedAt() != "" {
			continue
		}
		if remote.GetDekEncrypted() != "" && privPEM != "" {
			if dek, err := crypto.DecryptDEKWithPrivateKey(remote.GetDekEncrypted(), privPEM); err == nil {
				_ = crypto.SetLocalDEK(remote.GetId(), dek)
			}
		}
		role := strings.ToLower(strings.TrimSpace(remote.GetRole()))
		if role == "" {
			role = "member"
		}
		_ = s.store.UpsertWorkspace(store.Workspace{
			ID:           remote.GetId(),
			Name:         remote.GetName(),
			DEKEncrypted: remote.GetDekEncrypted(),
			IsSynced:     true,
			Role:         role,
			UpdatedAt:    remote.GetUpdatedAt(),
		})
	}
	return s.store.ListWorkspaces()
}

// CreateCloudWorkspace creates a new E2EE cloud workspace via WorkspaceService (Pro).
func (s *Service) CreateCloudWorkspace(name string) (*store.Workspace, error) {
	email, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	pubPEM, _, err := crypto.GetOrCreateUserKeyPair(email)
	if err != nil {
		return nil, err
	}
	dek, err := crypto.GenerateDEK()
	if err != nil {
		return nil, err
	}
	dekEnc, err := crypto.EncryptDEKWithPublicKey(dek, pubPEM)
	if err != nil {
		return nil, err
	}

	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := kodaapiv1.NewWorkspaceServiceClient(conn)
	resp, err := client.CreateWorkspace(ctx, &kodaapiv1.CreateWorkspaceRequest{
		Name:         strings.TrimSpace(name),
		DekEncrypted: dekEnc,
		Seats:        5,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	rw := resp.GetWorkspace()
	if rw == nil {
		return nil, errors.New("unexpected empty workspace response")
	}
	_ = crypto.SetLocalDEK(rw.GetId(), dek)
	ws := store.Workspace{
		ID:           rw.GetId(),
		Name:         rw.GetName(),
		DEKEncrypted: rw.GetDekEncrypted(),
		IsSynced:     true,
		Role:         "owner",
		UpdatedAt:    rw.GetUpdatedAt(),
	}
	if err := s.store.UpsertWorkspace(ws); err != nil {
		return nil, err
	}
	return &ws, nil
}

func (s *Service) GetTeams(workspaceID string) (*WorkspaceTeams, error) {
	_, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := kodaapiv1.NewWorkspaceServiceClient(conn)
	resp, err := client.GetTeams(ctx, &kodaapiv1.GetTeamsRequest{WorkspaceId: workspaceID})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	members := make([]TeamMember, 0, len(resp.GetMembers()))
	for _, m := range resp.GetMembers() {
		members = append(members, TeamMember{
			ID:            m.GetId(),
			UserID:        m.GetUserId(),
			Name:          m.GetName(),
			Email:         m.GetEmail(),
			Role:          roleFromProto(m.GetRole()),
			Status:        m.GetStatus(),
			ExpiresAtUnix: m.GetExpiresAtUnix(),
			IsExpired:     m.GetIsExpired(),
		})
	}
	return &WorkspaceTeams{
		WorkspaceID:   resp.GetWorkspaceId(),
		WorkspaceName: resp.GetWorkspaceName(),
		SeatsLimit:    resp.GetSeatsLimit(),
		SeatsUsed:     resp.GetSeatsUsed(),
		IsExpired:     resp.GetIsExpired(),
		Members:       members,
	}, nil
}

func (s *Service) InviteMember(workspaceID, targetEmail, role string) (*TeamMember, error) {
	ownerEmail, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	targetEmail = strings.TrimSpace(strings.ToLower(targetEmail))
	if targetEmail == "" {
		return nil, errors.New("email is required")
	}
	ws, err := s.store.GetWorkspaceByID(workspaceID)
	if err != nil {
		return nil, err
	}
	dek, err := s.ensureWorkspaceDEK(ownerEmail, ws)
	if err != nil {
		return nil, err
	}

	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := kodaapiv1.NewWorkspaceServiceClient(conn)
	lookup, err := client.LookupUserByEmail(ctx, &kodaapiv1.LookupUserByEmailRequest{Email: targetEmail})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	var dekEnc, inviteKey string
	if lookup.GetIsRegistered() && strings.TrimSpace(lookup.GetPublicKey()) != "" {
		dekEnc, err = crypto.EncryptDEKWithPublicKey(dek, lookup.GetPublicKey())
		if err != nil {
			return nil, fmt.Errorf("wrap dek for invitee: %w", err)
		}
	} else {
		inviteKey, err = crypto.GenerateInviteKey()
		if err != nil {
			return nil, err
		}
	}

	name := lookup.GetName()
	if name == "" {
		name = strings.Split(targetEmail, "@")[0]
	}

	resp, err := client.InviteMember(ctx, &kodaapiv1.InviteMemberRequest{
		WorkspaceId:  workspaceID,
		Name:         name,
		Email:        targetEmail,
		Role:         roleToProto(role),
		DekEncrypted: dekEnc,
		InviteKey:    inviteKey,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	m := resp.GetMember()
	return &TeamMember{
		ID:            m.GetId(),
		UserID:        m.GetUserId(),
		Name:          m.GetName(),
		Email:         m.GetEmail(),
		Role:          roleFromProto(m.GetRole()),
		Status:        m.GetStatus(),
		ExpiresAtUnix: m.GetExpiresAtUnix(),
		IsExpired:     m.GetIsExpired(),
	}, nil
}

func (s *Service) ResendInvitation(workspaceID, targetUserID string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).ResendInvitation(ctx, &kodaapiv1.ResendInvitationRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return nil
}

func (s *Service) RevokeInvitation(workspaceID, targetUserID string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).RevokeInvitation(ctx, &kodaapiv1.RevokeInvitationRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return nil
}

func (s *Service) RemoveMember(workspaceID, targetUserID string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).RemoveWorkspaceUser(ctx, &kodaapiv1.RemoveWorkspaceUserRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return nil
}

func (s *Service) ListInvitations() ([]WorkspaceInvitation, error) {
	_, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	resp, err := kodaapiv1.NewWorkspaceServiceClient(conn).ListInvitations(ctx, &kodaapiv1.ListInvitationsRequest{})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	out := make([]WorkspaceInvitation, 0, len(resp.GetInvitations()))
	for _, inv := range resp.GetInvitations() {
		out = append(out, WorkspaceInvitation{
			ID:            inv.GetId(),
			WorkspaceID:   inv.GetWorkspaceId(),
			WorkspaceName: inv.GetWorkspaceName(),
			InviterName:   inv.GetInviterName(),
			Role:          roleFromProto(inv.GetRole()),
			DEKEncrypted:  inv.GetDekEncrypted(),
			InviteKey:     inv.GetInviteKey(),
			CreatedAt:     inv.GetCreatedAt(),
			ExpiresAtUnix: inv.GetExpiresAtUnix(),
			IsExpired:     inv.GetIsExpired(),
		})
	}
	return out, nil
}

func (s *Service) AcceptInvitation(invitationID, dekEncrypted string) (*store.Workspace, error) {
	email, token, err := requireSession()
	if err != nil {
		return nil, err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	resp, err := kodaapiv1.NewWorkspaceServiceClient(conn).AcceptInvitation(ctx, &kodaapiv1.AcceptInvitationRequest{
		InvitationId: invitationID,
		DekEncrypted: dekEncrypted,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	rw := resp.GetWorkspace()
	if rw == nil {
		return nil, errors.New("unexpected empty workspace response")
	}
	enc := rw.GetDekEncrypted()
	if enc == "" {
		enc = dekEncrypted
	}
	if enc != "" {
		if _, priv, err := crypto.GetOrCreateUserKeyPair(email); err == nil {
			if dek, err := crypto.DecryptDEKWithPrivateKey(enc, priv); err == nil {
				_ = crypto.SetLocalDEK(rw.GetId(), dek)
			}
		}
	}
	ws := store.Workspace{
		ID:           rw.GetId(),
		Name:         rw.GetName(),
		DEKEncrypted: enc,
		IsSynced:     true,
		Role:         strings.ToLower(strings.TrimSpace(rw.GetRole())),
		UpdatedAt:    rw.GetUpdatedAt(),
	}
	if ws.Role == "" {
		ws.Role = "member"
	}
	if err := s.store.UpsertWorkspace(ws); err != nil {
		return nil, err
	}
	return &ws, nil
}

func (s *Service) RejectInvitation(invitationID string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).RejectInvitation(ctx, &kodaapiv1.RejectInvitationRequest{
		InvitationId: invitationID,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return nil
}

func (s *Service) DeleteWorkspace(workspaceID, password string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).DeleteWorkspace(ctx, &kodaapiv1.DeleteWorkspaceRequest{
		WorkspaceId: workspaceID,
		Password:    password,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return s.store.DeleteWorkspace(workspaceID)
}

func (s *Service) LeaveWorkspace(workspaceID, password string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).LeaveWorkspace(ctx, &kodaapiv1.LeaveWorkspaceRequest{
		WorkspaceId: workspaceID,
		Password:    password,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return s.store.DeleteWorkspace(workspaceID)
}

func (s *Service) UpdateWorkspace(workspaceID, name string) error {
	_, token, err := requireSession()
	if err != nil {
		return err
	}
	conn, err := auth.SharedGRPC()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()
	_, err = kodaapiv1.NewWorkspaceServiceClient(conn).UpdateWorkspace(ctx, &kodaapiv1.UpdateWorkspaceRequest{
		WorkspaceId: workspaceID,
		Name:        name,
	})
	if err != nil {
		return auth.CleanError(err)
	}
	return nil
}
