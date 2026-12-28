package auth

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"

	platformv1 "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"github.com/kodahq-cloud/term/internal/crypto"
	"google.golang.org/grpc/metadata"
)

// DeviceApprovalInfo describes a cross-app device-to-device key transfer request.
type DeviceApprovalInfo struct {
	ID               string `json:"id"`
	TempPublicKey    string `json:"temp_public_key"`
	DeviceName       string `json:"device_name"`
	Status           string `json:"status"`
	EncryptedPayload string `json:"encrypted_payload,omitempty"`
	ExpiresAt        string `json:"expires_at"`
	CreatedAt        string `json:"created_at"`
}

type deviceTransferPayload struct {
	PrivateKey   string `json:"private_key"`
	RecoveryCode string `json:"recovery_code,omitempty"`
}

var (
	deviceApprovalMu      sync.Mutex
	pendingApprovalPrivKM string
)

func approvalAuthedCtx(token string, timeout time.Duration) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	if strings.TrimSpace(token) != "" {
		ctx = metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+strings.TrimSpace(token))
	}
	return ctx, cancel
}

func pbApprovalToInfo(r *platformv1.DeviceApprovalRequestInfo) *DeviceApprovalInfo {
	if r == nil {
		return nil
	}
	return &DeviceApprovalInfo{
		ID:               r.GetId(),
		TempPublicKey:    r.GetTempPublicKey(),
		DeviceName:       r.GetDeviceName(),
		Status:           r.GetStatus(),
		EncryptedPayload: r.GetEncryptedPayload(),
		ExpiresAt:        r.GetExpiresAt(),
		CreatedAt:        r.GetCreatedAt(),
	}
}

func defaultApprovalDeviceName() string {
	host, err := os.Hostname()
	if err != nil || strings.TrimSpace(host) == "" {
		host = runtime.GOOS
	}
	return "Koda Term (" + strings.TrimSpace(host) + ")"
}

// StartDeviceApproval creates a pending key-transfer request that can be approved
// from any signed-in unlocked Koda app (koda-api, koda-db, or another koda-term instance).
func (s *Service) StartDeviceApproval() (*DeviceApprovalInfo, error) {
	_, access, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(access) == "" {
		return nil, ErrSessionExpired
	}

	tempPub, tempPriv, err := crypto.GenerateRSAKeyPair()
	if err != nil {
		return nil, err
	}

	deviceApprovalMu.Lock()
	pendingApprovalPrivKM = tempPriv
	deviceApprovalMu.Unlock()

	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := approvalAuthedCtx(access, 10*time.Second)
	defer cancel()

	resp, err := client.CreateDeviceApproval(ctx, &platformv1.CreateDeviceApprovalRequest{
		TempPublicKey: tempPub,
		DeviceName:    defaultApprovalDeviceName(),
	})
	if err != nil {
		return nil, err
	}
	return pbApprovalToInfo(resp.GetRequest()), nil
}

// PollDeviceApproval checks the status of a pending approval request and, once approved,
// decrypts and saves the transferred account private key (and recovery code if included).
func (s *Service) PollDeviceApproval(requestID string) (*DeviceApprovalInfo, error) {
	email, access, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(access) == "" {
		return nil, ErrSessionExpired
	}

	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := approvalAuthedCtx(access, 10*time.Second)
	defer cancel()

	resp, err := client.GetDeviceApprovalStatus(ctx, &platformv1.GetDeviceApprovalStatusRequest{
		RequestId: strings.TrimSpace(requestID),
	})
	if err != nil {
		return nil, err
	}
	info := pbApprovalToInfo(resp.GetRequest())
	if info == nil {
		return nil, errors.New("approval request not found")
	}

	if info.Status == "approved" && info.EncryptedPayload != "" {
		deviceApprovalMu.Lock()
		tempPriv := pendingApprovalPrivKM
		deviceApprovalMu.Unlock()
		if tempPriv == "" {
			return nil, errors.New("ephemeral approval key is missing; please restart the request")
		}

		plainBytes, err := crypto.DecryptHybridPayload(info.EncryptedPayload, tempPriv)
		if err != nil {
			return nil, err
		}
		var payload deviceTransferPayload
		if err := json.Unmarshal(plainBytes, &payload); err != nil {
			return nil, err
		}
		pubPEM, err := crypto.ExtractPublicKeyFromPrivateKey(payload.PrivateKey)
		if err != nil {
			return nil, err
		}
		if err := crypto.SaveUserKeyPair(email, pubPEM, payload.PrivateKey); err != nil {
			return nil, err
		}
		if strings.TrimSpace(payload.RecoveryCode) != "" {
			_ = crypto.SaveRecoveryCode(email, payload.RecoveryCode)
		}

		deviceApprovalMu.Lock()
		pendingApprovalPrivKM = ""
		deviceApprovalMu.Unlock()

		info.Status = "completed"
		info.EncryptedPayload = ""
	}
	return info, nil
}

// ListPendingDeviceApprovals returns pending approval requests across all Koda apps for this user.
func (s *Service) ListPendingDeviceApprovals() ([]*DeviceApprovalInfo, error) {
	_, access, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(access) == "" {
		return nil, ErrSessionExpired
	}

	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := approvalAuthedCtx(access, 10*time.Second)
	defer cancel()

	resp, err := client.ListPendingDeviceApprovals(ctx, &platformv1.ListPendingDeviceApprovalsRequest{})
	if err != nil {
		return nil, err
	}
	out := make([]*DeviceApprovalInfo, 0, len(resp.GetRequests()))
	for _, r := range resp.GetRequests() {
		out = append(out, pbApprovalToInfo(r))
	}
	return out, nil
}

// ApproveDeviceRequest encrypts this device's private key (+ recovery code) for the requesting device.
func (s *Service) ApproveDeviceRequest(requestID, tempPublicKey string) error {
	email, access, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(access) == "" {
		return ErrSessionExpired
	}

	_, privPEM, err := crypto.GetOrCreateUserKeyPair(email)
	if err != nil || strings.TrimSpace(privPEM) == "" {
		return errors.New("this device does not have an unlocked private key")
	}
	recoveryCode, _ := crypto.GetRecoveryCode(email)

	raw, err := json.Marshal(deviceTransferPayload{
		PrivateKey:   privPEM,
		RecoveryCode: recoveryCode,
	})
	if err != nil {
		return err
	}
	encPayload, err := crypto.EncryptHybridPayload(raw, tempPublicKey)
	if err != nil {
		return err
	}

	client, conn, err := dialAuth()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := approvalAuthedCtx(access, 10*time.Second)
	defer cancel()

	_, err = client.ApproveDevice(ctx, &platformv1.ApproveDeviceRequest{
		RequestId:        strings.TrimSpace(requestID),
		EncryptedPayload: encPayload,
	})
	return err
}

// RejectDeviceApproval rejects a pending approval request.
func (s *Service) RejectDeviceApproval(requestID string) error {
	_, access, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(access) == "" {
		return ErrSessionExpired
	}

	client, conn, err := dialAuth()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := approvalAuthedCtx(access, 10*time.Second)
	defer cancel()

	_, err = client.RejectDeviceApproval(ctx, &platformv1.RejectDeviceApprovalRequest{
		RequestId: strings.TrimSpace(requestID),
	})
	return err
}
