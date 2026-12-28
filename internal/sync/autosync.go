package sync

import (
	"context"

	"github.com/kodahq-cloud/core/autosync"
	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
	"github.com/kodahq-cloud/term/internal/auth"
	"google.golang.org/grpc/metadata"
)

func (s *Service) emitSyncUpdated(workspaceID string) {
	s.syncMu.Lock()
	fn := s.emit
	s.syncMu.Unlock()
	if fn != nil {
		fn("sync:updated", map[string]string{"workspaceId": workspaceID})
	}
}

func isSessionProActive() bool {
	_, token, profile, ok := auth.CurrentSession()
	if !ok || token == "" || profile == nil {
		return false
	}
	planRaw, _ := profile["plan"].(string)
	endRaw, _ := profile["subscription_end_at"].(string)
	return autosync.IsProActive(planRaw, endRaw)
}

// triggerPullSync pulls all synced workspaces (or a single targeted workspace).
func (s *Service) triggerPullSync(targetWorkspaceID string) {
	if !isSessionProActive() {
		return
	}
	if targetWorkspaceID != "" {
		if _, err := s.PullWorkspace(targetWorkspaceID); err == nil {
			s.emitSyncUpdated(targetWorkspaceID)
		}
		return
	}
	workspaces, err := s.SyncWorkspaces()
	if err != nil {
		return
	}
	anyPulled := false
	for _, ws := range workspaces {
		if !ws.IsSynced {
			continue
		}
		if _, pErr := s.PullWorkspace(ws.ID); pErr == nil {
			anyPulled = true
		}
	}
	if anyPulled {
		s.emitSyncUpdated("")
	}
}

// StartAutoSync uses the shared core/autosync worker:
//  1. Initial catch-up sync on startup/login (Pro only — no guest tier)
//  2. 5-minute heartbeat safety net
//  3. Live EventService.StreamEvents subscription with targeted per-event sync
func (s *Service) StartAutoSync(ctx context.Context) {
	s.syncMu.Lock()
	if s.syncWorker != nil {
		s.syncMu.Unlock()
		return
	}
	worker := autosync.NewWorker(autosync.Config{
		GetToken: func() string {
			_, token, _, ok := auth.CurrentSession()
			if !ok {
				return ""
			}
			return token
		},
		IsProActive: isSessionProActive,
		OpenStream: func(streamCtx context.Context, token string) (autosync.EventStream, func(), error) {
			conn, err := auth.DialGRPC()
			if err != nil {
				return nil, nil, err
			}
			authStreamCtx := metadata.AppendToOutgoingContext(streamCtx, "authorization", "Bearer "+token)
			stream, err := kodaapiv1.NewEventServiceClient(conn).StreamEvents(authStreamCtx, &kodaapiv1.StreamEventsRequest{})
			if err != nil {
				_ = conn.Close()
				return nil, nil, err
			}
			return stream, func() { _ = conn.Close() }, nil
		},
		OnCatchUp: func(_ context.Context) {
			s.triggerPullSync("")
		},
		OnHeartbeat: func(_ context.Context) {
			s.triggerPullSync("")
		},
		OnEvent: func(_ context.Context, event *kodaapiv1.WorkspaceEvent) {
			switch event.GetType() {
			case kodaapiv1.EventType_EVENT_TYPE_SUBSCRIPTION_CHANGED,
				kodaapiv1.EventType_EVENT_TYPE_WORKSPACE_UPDATED:
				_, _ = s.SyncWorkspaces()
			}
			s.triggerPullSync(event.GetWorkspaceId())
		},
	})
	s.syncWorker = worker
	s.syncMu.Unlock()

	worker.Start(ctx)
}

// StopAutoSync stops the background auto-sync worker and live event stream.
func (s *Service) StopAutoSync() {
	s.syncMu.Lock()
	worker := s.syncWorker
	s.syncWorker = nil
	s.syncMu.Unlock()
	if worker != nil {
		worker.Stop()
	}
}
