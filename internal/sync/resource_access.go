package sync

import (
	"context"
	"time"

	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
	"github.com/kodahq-cloud/term/internal/auth"
)

type ResourceAccessItem struct {
	ResourceType string `json:"resource_type"`
	ResourceID   string `json:"resource_id"`
	HasAccess    bool   `json:"has_access"`
	Role         string `json:"role"`
}

type UserResourceAccessResult struct {
	Items     []ResourceAccessItem `json:"items"`
	CanManage bool                 `json:"can_manage"`
}

func (s *Service) GetUserResourceAccess(workspaceID, targetUserID, resourceType string) (*UserResourceAccessResult, error) {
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

	resp, err := kodaapiv1.NewWorkspaceServiceClient(conn).GetUserResourceAccess(ctx, &kodaapiv1.GetUserResourceAccessRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
		ResourceType: resourceType,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	items := make([]ResourceAccessItem, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		items = append(items, ResourceAccessItem{
			ResourceType: it.GetResourceType(),
			ResourceID:   it.GetResourceId(),
			HasAccess:    it.GetHasAccess(),
			Role:         it.GetRole(),
		})
	}
	return &UserResourceAccessResult{
		Items:     items,
		CanManage: resp.GetCanManage(),
	}, nil
}

func (s *Service) SetUserResourceAccess(workspaceID, targetUserID string, items []ResourceAccessItem) ([]ResourceAccessItem, error) {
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

	assignments := make([]*kodaapiv1.ResourceAccessAssignment, 0, len(items))
	for _, it := range items {
		assignments = append(assignments, &kodaapiv1.ResourceAccessAssignment{
			ResourceType: it.ResourceType,
			ResourceId:   it.ResourceID,
			HasAccess:    it.HasAccess,
			Role:         it.Role,
		})
	}
	resp, err := kodaapiv1.NewWorkspaceServiceClient(conn).SetUserResourceAccess(ctx, &kodaapiv1.SetUserResourceAccessRequest{
		WorkspaceId:  workspaceID,
		TargetUserId: targetUserID,
		Assignments:  assignments,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	out := make([]ResourceAccessItem, 0, len(resp.GetItems()))
	for _, it := range resp.GetItems() {
		out = append(out, ResourceAccessItem{
			ResourceType: it.GetResourceType(),
			ResourceID:   it.GetResourceId(),
			HasAccess:    it.GetHasAccess(),
			Role:         it.GetRole(),
		})
	}
	return out, nil
}
