package sync

import (
	"context"
	"math/rand/v2"
	"strings"
	"time"

	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
	"github.com/kodahq-cloud/term/internal/auth"
	"google.golang.org/grpc/metadata"
)

const (
	autoSyncHeartbeatInterval = 5 * time.Minute
	autoSyncRetryOnErrDelay   = 3 * time.Second
	autoSyncReconnectBackoff  = 1 * time.Second
	autoSyncIdleTokenPoll     = 2 * time.Second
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
	plan := strings.ToLower(strings.TrimSpace(planRaw))
	if plan != "pro" && plan != "team" && plan != "enterprise" {
		return false
	}
	endRaw, _ := profile["subscription_end_at"].(string)
	endRaw = strings.TrimSpace(endRaw)
	if endRaw == "" {
		return true
	}
	end, err := time.Parse(time.RFC3339, endRaw)
	if err != nil {
		return true
	}
	return end.After(time.Now())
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

// StartAutoSync mirrors koda-api's live gRPC event streaming sync worker:
//  1. Initial catch-up sync on startup/login
//  2. 5-minute heartbeat safety net in a dedicated goroutine
//  3. Live EventService.StreamEvents subscription with reconnect & 100-500ms jitter
func (s *Service) StartAutoSync(ctx context.Context) {
	s.syncMu.Lock()
	if s.syncStopCh != nil {
		s.syncMu.Unlock()
		return
	}
	stopCh := make(chan struct{})
	s.syncStopCh = stopCh
	s.syncMu.Unlock()

	go func() {
		// 1. Initial catch-up sync on startup
		s.triggerPullSync("")

		// 2. Heartbeat safety net (5 minutes)
		go func() {
			heartbeat := time.NewTicker(autoSyncHeartbeatInterval)
			defer heartbeat.Stop()
			for {
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-heartbeat.C:
					s.triggerPullSync("")
				}
			}
		}()

		// 3. Live gRPC event stream loop
		for {
			select {
			case <-stopCh:
				return
			case <-ctx.Done():
				return
			default:
			}

			_, token, _, ok := auth.CurrentSession()
			if !ok || token == "" || !isSessionProActive() {
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-time.After(autoSyncIdleTokenPoll):
					continue
				}
			}

			conn, err := auth.DialGRPC()
			if err != nil {
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-time.After(autoSyncRetryOnErrDelay):
					continue
				}
			}

			streamCtx, streamCancel := context.WithCancel(ctx)
			stopWatcherDone := make(chan struct{})
			go func() {
				defer close(stopWatcherDone)
				select {
				case <-stopCh:
					streamCancel()
				case <-ctx.Done():
					streamCancel()
				case <-streamCtx.Done():
				}
			}()

			authStreamCtx := metadata.AppendToOutgoingContext(streamCtx, "authorization", "Bearer "+token)
			stream, err := kodaapiv1.NewEventServiceClient(conn).StreamEvents(authStreamCtx, &kodaapiv1.StreamEventsRequest{})
			if err != nil {
				streamCancel()
				<-stopWatcherDone
				_ = conn.Close()
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-time.After(autoSyncRetryOnErrDelay):
					continue
				}
			}

			// Catch-up sync on stream connect/reconnect
			s.triggerPullSync("")

			for {
				select {
				case <-stopCh:
					streamCancel()
					<-stopWatcherDone
					_ = conn.Close()
					return
				case <-ctx.Done():
					streamCancel()
					<-stopWatcherDone
					_ = conn.Close()
					return
				default:
				}

				event, recvErr := stream.Recv()
				if recvErr != nil {
					break
				}
				if event == nil {
					continue
				}

				// Small jitter (100-500ms) avoids thundering-herd pulls across clients.
				jitter := time.Duration(100+rand.IntN(400)) * time.Millisecond
				select {
				case <-stopCh:
					streamCancel()
					<-stopWatcherDone
					_ = conn.Close()
					return
				case <-ctx.Done():
					streamCancel()
					<-stopWatcherDone
					_ = conn.Close()
					return
				case <-time.After(jitter):
				}

				s.triggerPullSync(event.GetWorkspaceId())
			}

			streamCancel()
			<-stopWatcherDone
			_ = conn.Close()

			select {
			case <-stopCh:
				return
			case <-ctx.Done():
				return
			case <-time.After(autoSyncReconnectBackoff):
			}
		}
	}()
}

// StopAutoSync stops the background auto-sync worker and live event stream.
func (s *Service) StopAutoSync() {
	s.syncMu.Lock()
	if s.syncStopCh != nil {
		close(s.syncStopCh)
		s.syncStopCh = nil
	}
	s.syncMu.Unlock()
}
