package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/kodahq-cloud/core/grpcendpoint"
	platformv1 "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"github.com/kodahq-cloud/term/internal/crypto"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/zalando/go-keyring"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	keyringService  = "koda-term"
	currentUserKey  = "session:current_user"
	defaultGRPCAddr = "127.0.0.1:50051"
)

var (
	refreshMu         sync.Mutex
	authEmitterMu     sync.RWMutex
	authEventEmitter  func(name string, data any)
	ErrSessionExpired = errors.New("SESSION_EXPIRED: Your session has expired, please sign in again.")
)

func (s *Service) SetEmitter(fn func(name string, data any)) {
	authEmitterMu.Lock()
	authEventEmitter = fn
	authEmitterMu.Unlock()
}

func emitAuthExpired(reason string) {
	authEmitterMu.RLock()
	fn := authEventEmitter
	authEmitterMu.RUnlock()
	if fn != nil {
		fn("auth:expired", map[string]string{"reason": reason})
	}
}

func isAuthError(err error) bool {
	if err == nil {
		return false
	}
	if st, ok := status.FromError(err); ok {
		if st.Code() == codes.Unauthenticated || st.Code() == codes.PermissionDenied {
			return true
		}
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "invalid or expired token") ||
		strings.Contains(lower, "unauthorized") ||
		strings.Contains(lower, "invalid token") ||
		strings.Contains(lower, "session expired") ||
		strings.Contains(lower, "session not found")
}

// refreshAccessToken exchanges the stored refresh token for a fresh access token.
// Concurrent callers serialize on refreshMu so a rotated refresh token is not reused.
// If refresh fails (non-network error), the local session is cleared and ErrSessionExpired is returned.
func refreshAccessToken(staleAccessToken string) (string, error) {
	refreshMu.Lock()
	defer refreshMu.Unlock()

	_, currentAccess, refresh, profile, ok := loadSession()
	if !ok {
		clearLocalSession()
		emitAuthExpired("missing session")
		return "", ErrSessionExpired
	}
	// Another goroutine already refreshed the token while we were waiting.
	if currentAccess != "" && currentAccess != staleAccessToken {
		return currentAccess, nil
	}
	if refresh == "" {
		clearLocalSession()
		emitAuthExpired("missing refresh token")
		return "", ErrSessionExpired
	}

	client, conn, err := dialAuth()
	if err != nil {
		return "", err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	rRes, rErr := client.RefreshToken(ctx, &platformv1.RefreshTokenRequest{RefreshToken: refresh})
	if rErr != nil {
		if rst, ok := status.FromError(rErr); ok && (rst.Code() == codes.Unavailable || rst.Code() == codes.DeadlineExceeded) {
			return "", cleanError(rErr)
		}
		clearLocalSession()
		emitAuthExpired(rErr.Error())
		return "", ErrSessionExpired
	}
	tokens := rRes.GetTokens()
	if tokens == nil || tokens.GetAccessToken() == "" {
		clearLocalSession()
		emitAuthExpired("empty access token")
		return "", ErrSessionExpired
	}
	if err := saveSession(profile, tokens.GetAccessToken(), tokens.GetRefreshToken()); err != nil {
		return "", err
	}
	return tokens.GetAccessToken(), nil
}

// WithAuthRetry executes fn with the current access token. On an auth error it refreshes
// the access token once and retries; if refreshing fails, the local session is cleared
// and ErrSessionExpired is returned so the UI forces logout.
func WithAuthRetry(fn func(accessToken string) error) error {
	_, accessToken, _, _, ok := loadSession()
	if !ok || accessToken == "" {
		clearLocalSession()
		return ErrSessionExpired
	}
	err := fn(accessToken)
	if err == nil || !isAuthError(err) {
		return err
	}
	newToken, rErr := refreshAccessToken(accessToken)
	if rErr != nil {
		return rErr
	}
	retryErr := fn(newToken)
	if retryErr != nil && isAuthError(retryErr) {
		clearLocalSession()
		return ErrSessionExpired
	}
	return retryErr
}

func defaultDeviceName() string {
	hostname, _ := os.Hostname()
	if hostname != "" {
		return hostname + " (" + runtime.GOOS + ")"
	}
	return "Desktop (" + runtime.GOOS + ")"
}

type User struct {
	ID                string `json:"id"`
	Name              string `json:"name"`
	Email             string `json:"email"`
	EmailVerified     bool   `json:"email_verified,omitempty"`
	Timezone          string `json:"timezone,omitempty"`
	Language          string `json:"language,omitempty"`
	Theme             string `json:"theme,omitempty"`
	Plan              string `json:"plan,omitempty"`
	SubscriptionEndAt string `json:"subscription_end_at,omitempty"`
	RecoveryCode      string `json:"recovery_code,omitempty"`
}

type Service struct {
	openURLMu sync.RWMutex
	openURL   func(string) error
}

var (
	defaultBrowserOpenerMu sync.RWMutex
	defaultBrowserOpener   func(string) error
)

// SetBrowserOpener registers the Wails browser opener used by OAuth flows on desktop.
func (s *Service) SetBrowserOpener(fn func(string) error) {
	s.openURLMu.Lock()
	s.openURL = fn
	s.openURLMu.Unlock()
	defaultBrowserOpenerMu.Lock()
	defaultBrowserOpener = fn
	defaultBrowserOpenerMu.Unlock()
}

func NewService() *Service {
	return &Service{}
}

func parseEnvBool(key string, defaultVal bool) bool {
	val := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	if val == "" {
		return defaultVal
	}
	return val == "1" || val == "true" || val == "yes"
}

func grpcEndpointConfig() grpcendpoint.Config {
	primaryAddr := strings.TrimSpace(os.Getenv("GRPC_SERVER_ADDR"))
	if primaryAddr == "" {
		primaryAddr = defaultGRPCAddr
	}
	return grpcendpoint.Config{
		PrimaryAddr:   primaryAddr,
		PrimaryUseTLS: parseEnvBool("GRPC_USE_TLS", false),
		DialOptions: []grpc.DialOption{
			grpc.WithChainUnaryInterceptor(func(
				ctx context.Context,
				method string,
				req, reply any,
				cc *grpc.ClientConn,
				invoker grpc.UnaryInvoker,
				opts ...grpc.CallOption,
			) error {
				ctx = metadata.AppendToOutgoingContext(ctx, "x-koda-product", "term")
				return invoker(ctx, method, req, reply, cc, opts...)
			}),
		},
	}
}

var (
	sharedGRPCMu      sync.Mutex
	sharedGRPCManager *grpcendpoint.Manager
	sharedGRPCConn    *grpc.ClientConn
	sharedGRPCCfgKey  string
)

func getGRPCManagerLocked(cfg grpcendpoint.Config) (*grpcendpoint.Manager, string, error) {
	key := fmt.Sprintf("%s|%v", cfg.PrimaryAddr, cfg.PrimaryUseTLS)
	if sharedGRPCManager != nil && sharedGRPCCfgKey == key {
		return sharedGRPCManager, key, nil
	}
	mgr, err := grpcendpoint.NewManager(cfg)
	if err != nil {
		return nil, "", errors.New("Unable to connect to server, please check your network connection.")
	}
	if sharedGRPCConn != nil {
		_ = sharedGRPCConn.Close()
		sharedGRPCConn = nil
	}
	if sharedGRPCManager != nil {
		_ = sharedGRPCManager.Close()
	}
	sharedGRPCManager = mgr
	sharedGRPCCfgKey = key
	return mgr, key, nil
}

// SharedGRPC returns a lazily initialized, reusable gRPC connection for the
// configured Koda server endpoint. Callers must NOT close the returned conn.
func SharedGRPC() (*grpc.ClientConn, error) {
	cfg := grpcEndpointConfig()

	sharedGRPCMu.Lock()
	defer sharedGRPCMu.Unlock()

	mgr, _, err := getGRPCManagerLocked(cfg)
	if err != nil {
		return nil, err
	}
	if sharedGRPCConn != nil {
		return sharedGRPCConn, nil
	}
	conn, err := mgr.Dial()
	if err != nil {
		return nil, errors.New("Unable to connect to server, please check your network connection.")
	}
	sharedGRPCConn = conn
	return conn, nil
}

// DialGRPC opens a new gRPC connection using the configured Koda server endpoint.
func DialGRPC() (*grpc.ClientConn, error) {
	cfg := grpcEndpointConfig()

	sharedGRPCMu.Lock()
	mgr, _, err := getGRPCManagerLocked(cfg)
	sharedGRPCMu.Unlock()
	if err != nil {
		return nil, err
	}
	conn, err := mgr.Dial()
	if err != nil {
		return nil, errors.New("Unable to connect to server, please check your network connection.")
	}
	return conn, nil
}

// WithAuth attaches the Bearer access token to outgoing gRPC metadata.
func WithAuth(ctx context.Context, accessToken string) context.Context {
	return withAuth(ctx, accessToken)
}

// CleanError converts gRPC status errors into user-facing messages.
func CleanError(err error) error {
	return cleanError(err)
}

// CurrentSession returns the cached email, access token, and profile map from the shared OS keychain.
func CurrentSession() (email, accessToken string, profile map[string]any, ok bool) {
	e, a, _, p, found := loadSession()
	return e, a, p, found
}

func dialAuth() (platformv1.AuthServiceClient, *grpc.ClientConn, error) {
	conn, err := DialGRPC()
	if err != nil {
		return nil, nil, err
	}
	return platformv1.NewAuthServiceClient(conn), conn, nil
}

func withAuth(ctx context.Context, accessToken string) context.Context {
	if accessToken == "" {
		return ctx
	}
	return metadata.NewOutgoingContext(ctx, metadata.Pairs("authorization", "Bearer "+accessToken))
}

func cleanError(err error) error {
	st, ok := status.FromError(err)
	if !ok {
		return err
	}
	msg := st.Message()
	lower := strings.ToLower(msg)
	if st.Code() == codes.Unavailable ||
		strings.Contains(lower, "connection refused") ||
		strings.Contains(lower, "error while dialing") {
		return errors.New("Unable to connect to server, please check your network connection.")
	}
	if msg != "" {
		return errors.New(msg)
	}
	return errors.New(st.Code().String())
}

func pbUserToProfile(u *platformv1.User) map[string]any {
	m := map[string]any{}
	put := func(k, v string) {
		if v != "" {
			m[k] = v
		}
	}
	put("id", u.GetId())
	put("email", u.GetEmail())
	put("name", u.GetName())
	put("timezone", u.GetTimezone())
	put("language", u.GetLanguage())
	put("theme", u.GetTheme())
	put("public_key", u.GetPublicKey())
	put("plan", u.GetPlan())
	put("subscription_end_at", u.GetSubscriptionEndAt())
	put("db_plan", u.GetDbPlan())
	put("db_subscription_end_at", u.GetDbSubscriptionEndAt())
	put("created_at", u.GetCreatedAt())
	m["email_verified"] = u.GetEmailVerified()
	return m
}

func userFromProfile(profile map[string]any) *User {
	str := func(k string) string {
		if v, ok := profile[k].(string); ok {
			return v
		}
		return ""
	}
	boolVal := func(k string) bool {
		if v, ok := profile[k].(bool); ok {
			return v
		}
		return false
	}
	email := str("email")
	name := str("name")
	if name == "" {
		name = email
	}
	return &User{
		ID:                str("id"),
		Name:              name,
		Email:             email,
		EmailVerified:     boolVal("email_verified"),
		Timezone:          str("timezone"),
		Language:          str("language"),
		Theme:             str("theme"),
		Plan:              str("plan"),
		SubscriptionEndAt: str("subscription_end_at"),
	}
}

type storedSession struct {
	Email        string         `json:"email"`
	AccessToken  string         `json:"access_token,omitempty"`
	RefreshToken string         `json:"refresh_token,omitempty"`
	UserData     map[string]any `json:"user_data,omitempty"`
}

func fallbackSessionPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".koda-term", "session.json"), nil
}

func loadSessionFile() (*storedSession, error) {
	p, err := fallbackSessionPath()
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	var s storedSession
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	if s.Email == "" {
		return nil, errors.New("empty session email")
	}
	return &s, nil
}

func saveSessionFile(profile map[string]any, access, refresh string) error {
	email, _ := profile["email"].(string)
	if email == "" {
		return errors.New("cannot save session without an email")
	}
	p, err := fallbackSessionPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}

	// Preserve existing tokens when updating only the profile (e.g. from GetCurrentUser).
	if access == "" || refresh == "" {
		if existing, err := loadSessionFile(); err == nil && existing.Email == email {
			if access == "" {
				access = existing.AccessToken
			}
			if refresh == "" {
				refresh = existing.RefreshToken
			}
		}
	}

	data := storedSession{
		Email:        email,
		AccessToken:  access,
		RefreshToken: refresh,
		UserData:     profile,
	}
	b, err := json.Marshal(data)
	if err != nil {
		return err
	}
	return os.WriteFile(p, b, 0o600)
}

func removeSessionFile() {
	if p, err := fallbackSessionPath(); err == nil {
		_ = os.Remove(p)
	}
}

func saveSession(profile map[string]any, access, refresh string) error {
	email, _ := profile["email"].(string)
	if email == "" {
		return errors.New("cannot save session without an email")
	}
	if err := keyring.Set(keyringService, currentUserKey, email); err != nil {
		// Fall back to a private config file when OS Secret Service (e.g. org.freedesktop.secrets) is unavailable.
		return saveSessionFile(profile, access, refresh)
	}
	if access != "" {
		_ = keyring.Set(keyringService, email+":access_token", access)
	}
	if refresh != "" {
		_ = keyring.Set(keyringService, email+":refresh_token", refresh)
	}
	if b, err := json.Marshal(profile); err == nil {
		_ = keyring.Set(keyringService, email+":user_data", string(b))
	}
	removeSessionFile()
	return nil
}

func loadSession() (email, access, refresh string, profile map[string]any, ok bool) {
	if kEmail, err := keyring.Get(keyringService, currentUserKey); err == nil && kEmail != "" {
		kAccess, _ := keyring.Get(keyringService, kEmail+":access_token")
		kRefresh, _ := keyring.Get(keyringService, kEmail+":refresh_token")
		kProfile := map[string]any{"email": kEmail}
		if raw, err := keyring.Get(keyringService, kEmail+":user_data"); err == nil && raw != "" {
			var parsed map[string]any
			if json.Unmarshal([]byte(raw), &parsed) == nil && parsed != nil {
				kProfile = parsed
			}
		}
		return kEmail, kAccess, kRefresh, kProfile, true
	}

	if fs, err := loadSessionFile(); err == nil && fs.Email != "" {
		fProfile := fs.UserData
		if fProfile == nil {
			fProfile = map[string]any{"email": fs.Email}
		}
		return fs.Email, fs.AccessToken, fs.RefreshToken, fProfile, true
	}

	return "", "", "", nil, false
}

func (s *Service) Login(email, password string) (*User, error) {
	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	resp, err := client.Login(ctx, &platformv1.LoginRequest{
		Email:      email,
		Password:   password,
		DeviceName: defaultDeviceName(),
	})
	if err != nil {
		return nil, cleanError(err)
	}
	if resp.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	profile := pbUserToProfile(resp.GetUser())
	tokens := resp.GetTokens()
	if err := saveSession(profile, tokens.GetAccessToken(), tokens.GetRefreshToken()); err != nil {
		return nil, err
	}
	u := userFromProfile(profile)

	// If this OAuth user has no E2EE encrypted private key yet (new registration / first-time setup),
	// generate a keypair + recovery code, upload to server, and return the recovery code to show once.
	if resp.GetUser().GetEncryptedPrivateKey() == "" && tokens.GetAccessToken() != "" {
		if pubPEM, privPEM, kErr := crypto.GetOrCreateUserKeyPair(u.Email); kErr == nil {
			if rc, rcErr := crypto.GenerateRecoveryCode(); rcErr == nil {
				if encPriv, eErr := crypto.EncryptPrivateKeyWithRecoveryCode(privPEM, rc); eErr == nil {
					setupCtx, setupCancel := context.WithTimeout(withAuth(context.Background(), tokens.GetAccessToken()), 15*time.Second)
					_, sErr := client.SetupEncryptionKeys(setupCtx, &platformv1.SetupEncryptionKeysRequest{
						PublicKey:           pubPEM,
						EncryptedPrivateKey: encPriv,
					})
					setupCancel()
					if sErr == nil {
						_ = crypto.SaveRecoveryCode(u.Email, rc)
						u.RecoveryCode = rc
					}
				}
			}
		}
	}
	return u, nil
}

func (s *Service) Register(name, email, password string) (*User, error) {
	pubPEM, privPEM, err := crypto.GetOrCreateUserKeyPair(email)
	if err != nil {
		return nil, fmt.Errorf("failed to generate encryption keypair: %w", err)
	}
	recoveryCode, err := crypto.GenerateRecoveryCode()
	if err != nil {
		return nil, fmt.Errorf("failed to generate recovery code: %w", err)
	}
	encPriv, err := crypto.EncryptPrivateKeyWithRecoveryCode(privPEM, recoveryCode)
	if err != nil {
		return nil, fmt.Errorf("failed to encrypt private key: %w", err)
	}

	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	resp, err := client.Register(ctx, &platformv1.RegisterRequest{
		Name:                name,
		Email:               email,
		Password:            password,
		PublicKey:           pubPEM,
		EncryptedPrivateKey: encPriv,
	})
	if err != nil {
		return nil, cleanError(err)
	}
	if resp.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	profile := pbUserToProfile(resp.GetUser())
	if tokens := resp.GetTokens(); tokens != nil && tokens.GetAccessToken() != "" {
		if err := saveSession(profile, tokens.GetAccessToken(), tokens.GetRefreshToken()); err != nil {
			return nil, err
		}
	}
	_ = crypto.SaveRecoveryCode(email, recoveryCode)
	u := userFromProfile(profile)
	u.RecoveryCode = recoveryCode
	return u, nil
}

func (s *Service) VerifyOTP(email, otp string) (string, error) {
	client, conn, err := dialAuth()
	if err != nil {
		return "", err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	resp, err := client.VerifyOTP(ctx, &platformv1.VerifyOTPRequest{
		Email: email,
		Otp:   otp,
	})
	if err != nil {
		return "", cleanError(err)
	}
	return resp.GetMessage(), nil
}

func (s *Service) ResendOTP(email string) (string, error) {
	client, conn, err := dialAuth()
	if err != nil {
		return "", err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	resp, err := client.ResendOTP(ctx, &platformv1.ResendOTPRequest{
		Email: email,
	})
	if err != nil {
		return "", cleanError(err)
	}
	return resp.GetMessage(), nil
}

func (s *Service) ForgotPassword(email string) error {
	client, conn, err := dialAuth()
	if err != nil {
		return err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	_, err = client.ForgotPassword(ctx, &platformv1.ForgotPasswordRequest{
		Email: email,
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

func (s *Service) ResetPassword(email, otp, newPassword string) error {
	client, conn, err := dialAuth()
	if err != nil {
		return err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	_, err = client.ResetPassword(ctx, &platformv1.ResetPasswordRequest{
		Email:       email,
		Otp:         otp,
		NewPassword: newPassword,
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

// RestoreSession validates the shared Koda session from the OS keychain via gRPC,
// refreshing expired access tokens when possible. Falls back to the cached profile
// when the server is unreachable.
func (s *Service) RestoreSession() (*User, error) {
	_, access, _, profile, ok := loadSession()
	if !ok {
		return nil, nil
	}

	client, conn, err := dialAuth()
	if err != nil {
		return userFromProfile(profile), nil
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	res, err := client.GetCurrentUser(withAuth(ctx, access), &platformv1.GetCurrentUserRequest{})
	if err == nil {
		if fresh := res.GetUser(); fresh != nil {
			profile = pbUserToProfile(fresh)
			_ = saveSession(profile, "", "")
		}
		return userFromProfile(profile), nil
	}

	st, ok := status.FromError(err)
	if ok && (st.Code() == codes.Unauthenticated || st.Code() == codes.PermissionDenied) {
		if _, rErr := refreshAccessToken(access); rErr != nil {
			if errors.Is(rErr, ErrSessionExpired) {
				return nil, nil
			}
			return userFromProfile(profile), nil
		}
		return userFromProfile(profile), nil
	}

	return userFromProfile(profile), nil
}

func clearLocalSession() {
	if email, err := keyring.Get(keyringService, currentUserKey); err == nil && email != "" {
		_ = keyring.Delete(keyringService, email+":access_token")
		_ = keyring.Delete(keyringService, email+":refresh_token")
		_ = keyring.Delete(keyringService, email+":user_data")
	}
	_ = keyring.Delete(keyringService, currentUserKey)
	removeSessionFile()
}

func (s *Service) Logout() error {
	if _, access, _, _, ok := loadSession(); ok && access != "" {
		if client, conn, err := dialAuth(); err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_, _ = client.Logout(withAuth(ctx, access), &platformv1.LogoutRequest{})
			cancel()
			_ = conn.Close()
		}
	}
	clearLocalSession()
	return nil
}

func randomB64URL(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func pkceChallenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func openBrowser(rawURL string) error {
	if runtime.GOOS == "android" || runtime.GOOS == "ios" {
		application.Mobile.OpenURL(rawURL)
		return nil
	}
	defaultBrowserOpenerMu.RLock()
	opener := defaultBrowserOpener
	defaultBrowserOpenerMu.RUnlock()
	if opener != nil {
		if err := opener(rawURL); err == nil {
			return nil
		}
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", rawURL)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", rawURL)
	default:
		cmd = exec.Command("xdg-open", rawURL)
	}
	return cmd.Start()
}

func runOAuthPKCE(client platformv1.AuthServiceClient, provider string) (code, verifier, redirectURI string, err error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	if provider != "google" && provider != "github" {
		return "", "", "", errors.New("Unsupported OAuth provider.")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	cfg, err := client.GetOAuthConfig(ctx, &platformv1.GetOAuthConfigRequest{Provider: provider})
	cancel()
	if err != nil {
		return "", "", "", cleanError(err)
	}
	if cfg.GetClientId() == "" || !strings.HasPrefix(cfg.GetAuthUrl(), "https://") {
		return "", "", "", errors.New("Invalid OAuth configuration from server.")
	}

	verifier, err = randomB64URL(32)
	if err != nil {
		return "", "", "", err
	}
	challenge := pkceChallenge(verifier)
	state, err := randomB64URL(16)
	if err != nil {
		return "", "", "", err
	}

	stopKeepAlive := startOAuthKeepAlive()
	defer stopKeepAlive()

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", "", "", fmt.Errorf("Failed to start OAuth callback listener: %w", err)
	}
	defer listener.Close()

	port := listener.Addr().(*net.TCPAddr).Port
	redirectURI = fmt.Sprintf("http://127.0.0.1:%d/callback", port)

	q := url.Values{}
	q.Set("client_id", cfg.GetClientId())
	q.Set("redirect_uri", redirectURI)
	q.Set("response_type", "code")
	q.Set("scope", cfg.GetScopes())
	q.Set("state", state)
	q.Set("code_challenge", challenge)
	q.Set("code_challenge_method", "S256")
	sep := "?"
	if strings.Contains(cfg.GetAuthUrl(), "?") {
		sep = "&"
	}
	fullURL := cfg.GetAuthUrl() + sep + q.Encode()

	type cbResult struct {
		code string
		err  error
	}
	resCh := make(chan cbResult, 1)

	mux := http.NewServeMux()
	mux.HandleFunc("/callback", func(w http.ResponseWriter, r *http.Request) {
		rq := r.URL.Query()
		if oErr := rq.Get("error"); oErr != "" {
			desc := rq.Get("error_description")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = fmt.Fprintf(w, "<html><body><h2>Sign-in failed</h2><p>%s</p></body></html>", html.EscapeString(desc))
			resCh <- cbResult{err: fmt.Errorf("OAuth error: %s (%s)", oErr, desc)}
			return
		}
		if rq.Get("state") != state {
			http.Error(w, "Invalid OAuth state", http.StatusBadRequest)
			resCh <- cbResult{err: errors.New("Invalid OAuth state.")}
			return
		}
		c := rq.Get("code")
		if c == "" {
			http.Error(w, "Missing authorization code", http.StatusBadRequest)
			resCh <- cbResult{err: errors.New("Missing authorization code.")}
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		actionHTML := `<button type="button" class="btn" onclick="closeAndOpen()">Close &amp; Open Koda Term</button><div id="fallback" class="fallback">You can close this tab manually and return to the Koda Term app.</div>`
		if runtime.GOOS == "android" {
			actionHTML = `<a class="btn" href="intent://callback#Intent;package=cloud.kodahq.term;end" onclick="setTimeout(function(){window.close();},300)">Close &amp; Open Koda Term</a>`
		}
		_, _ = fmt.Fprintf(w, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Login successful! - Koda Term</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0b1120; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .card { max-width: 420px; width: 90%%; background: #111827; border: 1px solid #1e293b; border-radius: 16px; padding: 32px 28px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
  .badge { width: 52px; height: 52px; margin: 0 auto 18px; border-radius: 9999px; background: rgba(16,185,129,0.14); border: 1px solid rgba(16,185,129,0.35); color: #34d399; display: flex; align-items: center; justify-content: center; font-size: 26px; font-weight: 700; }
  h1 { margin: 0 0 10px; font-size: 20px; font-weight: 700; color: #f8fafc; }
  p { margin: 0; font-size: 14px; line-height: 1.6; color: #94a3b8; }
  .hint { margin-top: 14px; padding: 10px 14px; border-radius: 10px; background: rgba(59,130,246,0.1); border: 1px solid rgba(59,130,246,0.25); color: #93c5fd; font-size: 13px; font-weight: 500; }
  .btn { display: inline-block; margin-top: 18px; padding: 11px 22px; border: 0; border-radius: 10px; background: #1B91FF; color: #fff; text-decoration: none; font-size: 13px; font-weight: 600; cursor: pointer; transition: background 0.15s ease; }
  .btn:hover { background: #1577d6; }
  .fallback { display: none; margin-top: 12px; font-size: 12px; color: #94a3b8; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">&#10003;</div>
    <h1>Login successful!</h1>
    <p>Your account has been authenticated. You can close this tab and return to Koda Term.</p>
    %s
  </div>
  <script>
    function closeAndOpen() {
      window.open('', '_self');
      window.close();
      setTimeout(function () {
        var el = document.getElementById('fallback');
        if (el) el.style.display = 'block';
      }, 250);
    }
  </script>
</body>
</html>`, actionHTML)
		resCh <- cbResult{code: c}
	})

	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		_ = srv.Serve(listener)
	}()
	defer func() {
		shutCtx, shutCancel := context.WithTimeout(context.Background(), time.Second)
		defer shutCancel()
		_ = srv.Shutdown(shutCtx)
	}()

	if err := openBrowser(fullURL); err != nil {
		return "", "", "", fmt.Errorf("Failed to open browser: %w", err)
	}

	select {
	case r := <-resCh:
		if r.err != nil {
			return "", "", "", r.err
		}
		return r.code, verifier, redirectURI, nil
	case <-time.After(180 * time.Second):
		return "", "", "", errors.New("OAuth sign-in timed out.")
	}
}

func finishOAuthLogin(client platformv1.AuthServiceClient, resp *platformv1.OAuthLoginResponse) (*User, error) {
	if resp.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	profile := pbUserToProfile(resp.GetUser())
	tokens := resp.GetTokens()
	if err := saveSession(profile, tokens.GetAccessToken(), tokens.GetRefreshToken()); err != nil {
		return nil, err
	}
	u := userFromProfile(profile)

	// If this OAuth user has no E2EE encrypted private key yet (new registration / first-time setup),
	// generate a keypair + recovery code, upload to server, and return the recovery code to show once.
	if resp.GetUser().GetEncryptedPrivateKey() == "" && tokens.GetAccessToken() != "" {
		if pubPEM, privPEM, kErr := crypto.GetOrCreateUserKeyPair(u.Email); kErr == nil {
			if rc, rcErr := crypto.GenerateRecoveryCode(); rcErr == nil {
				if encPriv, eErr := crypto.EncryptPrivateKeyWithRecoveryCode(privPEM, rc); eErr == nil {
					setupCtx, setupCancel := context.WithTimeout(withAuth(context.Background(), tokens.GetAccessToken()), 15*time.Second)
					_, sErr := client.SetupEncryptionKeys(setupCtx, &platformv1.SetupEncryptionKeysRequest{
						PublicKey:           pubPEM,
						EncryptedPrivateKey: encPriv,
					})
					setupCancel()
					if sErr == nil {
						_ = crypto.SaveRecoveryCode(u.Email, rc)
						u.RecoveryCode = rc
					}
				}
			}
		}
	}
	return u, nil
}

// GetGoogleWebClientID returns GOOGLE_WEB_CLIENT_ID from the environment if set,
// otherwise fetches the configured Google client ID from the API server.
func (s *Service) GetGoogleWebClientID() (string, error) {
	if v := strings.TrimSpace(os.Getenv("GOOGLE_WEB_CLIENT_ID")); v != "" {
		return v, nil
	}
	client, conn, err := dialAuth()
	if err != nil {
		return "", err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cfg, err := client.GetOAuthConfig(ctx, &platformv1.GetOAuthConfigRequest{Provider: "google"})
	if err != nil {
		return "", cleanError(err)
	}
	id := strings.TrimSpace(cfg.GetClientId())
	if id == "" {
		return "", errors.New("Google OAuth client ID is not configured on the server.")
	}
	return id, nil
}

// OAuthLoginWithIDToken completes login using a native mobile Google/OAuth ID token
// without opening an external browser or loopback callback server.
func (s *Service) OAuthLoginWithIDToken(provider, idToken string) (*User, error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	idToken = strings.TrimSpace(idToken)
	if idToken == "" {
		return nil, errors.New("Missing OAuth ID token.")
	}
	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	resp, err := client.OAuthLogin(ctx, &platformv1.OAuthLoginRequest{
		Provider:   provider,
		IdToken:    idToken,
		DeviceName: defaultDeviceName(),
	})
	if err != nil {
		return nil, cleanError(err)
	}
	return finishOAuthLogin(client, resp)
}

func (s *Service) OAuthLogin(provider string) (*User, error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	code, verifier, redirectURI, err := runOAuthPKCE(client, provider)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	resp, err := client.OAuthLogin(ctx, &platformv1.OAuthLoginRequest{
		Provider:     provider,
		Code:         code,
		CodeVerifier: verifier,
		RedirectUri:  redirectURI,
		DeviceName:   defaultDeviceName(),
	})
	if err != nil {
		return nil, cleanError(err)
	}
	return finishOAuthLogin(client, resp)
}

type UserSession struct {
	ID           string `json:"id"`
	DeviceName   string `json:"device_name"`
	IPAddress    string `json:"ip_address"`
	UserAgent    string `json:"user_agent"`
	IsCurrent    bool   `json:"is_current"`
	CreatedAt    string `json:"created_at"`
	LastActiveAt string `json:"last_active_at"`
}

func (s *Service) ListSessions() ([]UserSession, error) {
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	var res *platformv1.ListSessionsResponse
	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 10*time.Second)
		defer cancel()
		var callErr error
		res, callErr = platformv1.NewAuthServiceClient(conn).ListSessions(ctx, &platformv1.ListSessionsRequest{})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return nil, err
		}
		return nil, cleanError(err)
	}

	sessions := make([]UserSession, 0, len(res.GetSessions()))
	for _, sess := range res.GetSessions() {
		sessions = append(sessions, UserSession{
			ID:           sess.GetId(),
			DeviceName:   sess.GetDeviceName(),
			IPAddress:    sess.GetIpAddress(),
			UserAgent:    sess.GetUserAgent(),
			IsCurrent:    sess.GetIsCurrent(),
			CreatedAt:    sess.GetCreatedAt(),
			LastActiveAt: sess.GetLastActiveAt(),
		})
	}
	return sessions, nil
}

func (s *Service) RevokeSession(sessionID string) error {
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 10*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).RevokeSession(ctx, &platformv1.RevokeSessionRequest{
			SessionId: strings.TrimSpace(sessionID),
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

func (s *Service) RevokeAllOtherSessions() error {
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 10*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).RevokeAllOtherSessions(ctx, &platformv1.RevokeAllOtherSessionsRequest{})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

func (s *Service) UpdateProfile(name, timezone, language, theme string) (*User, error) {
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	var res *platformv1.UpdateProfileResponse
	var usedToken string
	err = WithAuthRetry(func(accessToken string) error {
		usedToken = accessToken
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		var callErr error
		res, callErr = platformv1.NewAuthServiceClient(conn).UpdateProfile(ctx, &platformv1.UpdateProfileRequest{
			Name:     strings.TrimSpace(name),
			Timezone: strings.TrimSpace(timezone),
			Language: strings.TrimSpace(language),
			Theme:    strings.TrimSpace(theme),
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return nil, err
		}
		return nil, cleanError(err)
	}
	if res.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	_, _, refreshToken, _, _ := loadSession()
	profile := pbUserToProfile(res.GetUser())
	if err := saveSession(profile, usedToken, refreshToken); err != nil {
		return nil, err
	}
	return userFromProfile(profile), nil
}

func (s *Service) RequestChangeEmail(newEmail string) error {
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).RequestChangeEmail(ctx, &platformv1.RequestChangeEmailRequest{
			NewEmail: strings.TrimSpace(newEmail),
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

func (s *Service) VerifyChangeEmail(newEmail, otp string) (*User, error) {
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	var res *platformv1.VerifyChangeEmailResponse
	var usedToken string
	err = WithAuthRetry(func(accessToken string) error {
		usedToken = accessToken
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		var callErr error
		res, callErr = platformv1.NewAuthServiceClient(conn).VerifyChangeEmail(ctx, &platformv1.VerifyChangeEmailRequest{
			NewEmail: strings.TrimSpace(newEmail),
			Otp:      strings.TrimSpace(otp),
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return nil, err
		}
		return nil, cleanError(err)
	}
	if res.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	_, _, refreshToken, _, _ := loadSession()
	profile := pbUserToProfile(res.GetUser())
	if err := saveSession(profile, usedToken, refreshToken); err != nil {
		return nil, err
	}
	return userFromProfile(profile), nil
}

func (s *Service) ChangePassword(oldPassword, newPassword string) error {
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).ChangePassword(ctx, &platformv1.ChangePasswordRequest{
			OldPassword: oldPassword,
			NewPassword: newPassword,
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

type OAuthIdentity struct {
	Provider         string `json:"provider"`
	ProviderEmail    string `json:"provider_email"`
	ProviderUsername string `json:"provider_username"`
	CreatedAt        string `json:"created_at"`
}

type LinkedIdentities struct {
	Identities  []OAuthIdentity `json:"identities"`
	HasPassword bool            `json:"has_password"`
}

func (s *Service) ListLinkedIdentities() (*LinkedIdentities, error) {
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	var res *platformv1.ListLinkedIdentitiesResponse
	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		var callErr error
		res, callErr = platformv1.NewAuthServiceClient(conn).ListLinkedIdentities(ctx, &platformv1.ListLinkedIdentitiesRequest{})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return nil, err
		}
		return nil, cleanError(err)
	}

	identities := make([]OAuthIdentity, 0, len(res.GetIdentities()))
	for _, id := range res.GetIdentities() {
		identities = append(identities, OAuthIdentity{
			Provider:         id.GetProvider(),
			ProviderEmail:    id.GetProviderEmail(),
			ProviderUsername: id.GetProviderUsername(),
			CreatedAt:        id.GetCreatedAt(),
		})
	}
	return &LinkedIdentities{
		Identities:  identities,
		HasPassword: res.GetHasPassword(),
	}, nil
}

func (s *Service) LinkOAuthIdentity(provider string) error {
	provider = strings.ToLower(strings.TrimSpace(provider))
	client, conn, err := dialAuth()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	code, verifier, redirectURI, err := runOAuthPKCE(client, provider)
	if err != nil {
		return err
	}

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		_, callErr := client.LinkOAuthIdentity(ctx, &platformv1.LinkOAuthIdentityRequest{
			Provider:     provider,
			Code:         code,
			CodeVerifier: verifier,
			RedirectUri:  redirectURI,
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

func (s *Service) UnlinkOAuthIdentity(provider string) error {
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).UnlinkOAuthIdentity(ctx, &platformv1.UnlinkOAuthIdentityRequest{
			Provider: strings.ToLower(strings.TrimSpace(provider)),
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

func (s *Service) SetPassword(newPassword string) error {
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).SetPassword(ctx, &platformv1.SetPasswordRequest{
			NewPassword: newPassword,
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return err
		}
		return cleanError(err)
	}
	return nil
}

// ViewRecoveryCode verifies the user's password via gRPC and returns the stored E2EE recovery code.
func (s *Service) ViewRecoveryCode(password string) (string, error) {
	if strings.TrimSpace(password) == "" {
		return "", errors.New("password is required to view recovery code")
	}
	email, _, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(email) == "" {
		return "", errors.New("must be signed in")
	}

	conn, err := DialGRPC()
	if err != nil {
		return "", err
	}
	defer func() { _ = conn.Close() }()

	var valid bool
	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		resp, callErr := platformv1.NewAuthServiceClient(conn).VerifyPassword(ctx, &platformv1.VerifyPasswordRequest{
			Password: password,
		})
		if callErr != nil {
			return callErr
		}
		valid = resp.GetValid()
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return "", err
		}
		return "", cleanError(err)
	}
	if !valid {
		return "", errors.New("invalid password")
	}

	code, err := crypto.GetRecoveryCode(email)
	if err != nil || strings.TrimSpace(code) == "" {
		return "", errors.New("recovery code is not stored on this device; you can rotate to generate a new recovery code")
	}
	return code, nil
}

// ViewRecoveryCodeViaOAuth verifies the user via a connected OAuth provider and returns the stored recovery code.
func (s *Service) ViewRecoveryCodeViaOAuth(provider string) (string, error) {
	email, _, _, profile, ok := loadSession()
	if !ok || strings.TrimSpace(email) == "" {
		return "", errors.New("must be signed in")
	}

	client, conn, err := dialAuth()
	if err != nil {
		return "", err
	}
	defer func() { _ = conn.Close() }()

	code, verifier, redirectURI, err := runOAuthPKCE(client, strings.ToLower(strings.TrimSpace(provider)))
	if err != nil {
		return "", err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	resp, err := client.OAuthLogin(ctx, &platformv1.OAuthLoginRequest{
		Provider:     strings.ToLower(strings.TrimSpace(provider)),
		Code:         code,
		CodeVerifier: verifier,
		RedirectUri:  redirectURI,
	})
	if err != nil {
		return "", cleanError(err)
	}
	profileID, _ := profile["id"].(string)
	if resp.GetUser() == nil || (profileID != "" && resp.GetUser().GetId() != profileID) || !strings.EqualFold(resp.GetUser().GetEmail(), email) {
		return "", errors.New("OAuth account does not match the currently signed-in user")
	}

	rc, err := crypto.GetRecoveryCode(email)
	if err != nil || strings.TrimSpace(rc) == "" {
		return "", errors.New("recovery code is not stored on this device; you can rotate to generate a new recovery code")
	}
	return rc, nil
}

// RotateRecoveryCode generates a new E2EE recovery code, re-encrypts the local private key,
// uploads the updated key bundle to the server, and stores the new recovery code locally.
func (s *Service) RotateRecoveryCode() (string, error) {
	email, _, _, _, ok := loadSession()
	if !ok || strings.TrimSpace(email) == "" {
		return "", errors.New("must be signed in")
	}

	pubPEM, privPEM, err := crypto.GetOrCreateUserKeyPair(email)
	if err != nil {
		return "", err
	}

	newCode, err := crypto.GenerateRecoveryCode()
	if err != nil {
		return "", err
	}
	encryptedPrivKey, err := crypto.EncryptPrivateKeyWithRecoveryCode(privPEM, newCode)
	if err != nil {
		return "", err
	}

	conn, err := DialGRPC()
	if err != nil {
		return "", err
	}
	defer func() { _ = conn.Close() }()

	err = WithAuthRetry(func(accessToken string) error {
		ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
		defer cancel()
		_, callErr := platformv1.NewAuthServiceClient(conn).SetupEncryptionKeys(ctx, &platformv1.SetupEncryptionKeysRequest{
			PublicKey:           pubPEM,
			EncryptedPrivateKey: encryptedPrivKey,
		})
		return callErr
	})
	if err != nil {
		if errors.Is(err, ErrSessionExpired) {
			return "", err
		}
		return "", cleanError(err)
	}

	if err := crypto.SaveRecoveryCode(email, newCode); err != nil {
		return newCode, nil
	}
	return newCode, nil
}
