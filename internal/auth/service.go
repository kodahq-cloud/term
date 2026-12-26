package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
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
	"time"

	platformv1 "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"github.com/zalando/go-keyring"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const (
	keyringService  = "koda-term"
	currentUserKey  = "session:current_user"
	defaultGRPCAddr = "217.216.146.113:443"
)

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
}

type Service struct{}

func NewService() *Service {
	return &Service{}
}

func resolveGRPCEndpoint() (string, bool) {
	raw := strings.TrimSpace(os.Getenv("GRPC_SERVER_ADDR"))
	if raw == "" {
		raw = defaultGRPCAddr
	}
	explicitPlain := strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "grpc://")
	explicitTLS := strings.HasPrefix(raw, "https://") || strings.HasPrefix(raw, "grpcs://")
	envTLS := strings.ToLower(strings.TrimSpace(os.Getenv("GRPC_USE_TLS")))
	useEnvTLS := envTLS == "1" || envTLS == "true" || envTLS == "yes"

	hostPort := strings.TrimPrefix(raw, "https://")
	hostPort = strings.TrimPrefix(hostPort, "http://")
	hostPort = strings.TrimPrefix(hostPort, "grpcs://")
	hostPort = strings.TrimPrefix(hostPort, "grpc://")

	host := hostPort
	if h, _, err := net.SplitHostPort(hostPort); err == nil {
		host = h
	}
	ip := net.ParseIP(host)
	isLoopback := strings.EqualFold(host, "localhost") || (ip != nil && ip.IsLoopback())

	useTLS := useEnvTLS || explicitTLS || strings.HasSuffix(hostPort, ":443") || (!explicitPlain && !isLoopback)
	return hostPort, useTLS
}

// DialGRPC opens a shared gRPC connection using the configured Koda server endpoint.
func DialGRPC() (*grpc.ClientConn, error) {
	addr, useTLS := resolveGRPCEndpoint()
	var creds credentials.TransportCredentials
	if useTLS {
		creds = credentials.NewTLS(&tls.Config{MinVersion: tls.VersionTLS12})
	} else {
		creds = insecure.NewCredentials()
	}
	conn, err := grpc.NewClient(
		addr,
		grpc.WithTransportCredentials(creds),
		grpc.WithUnaryInterceptor(func(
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
	)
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
	cfgDir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cfgDir, keyringService, "session.json"), nil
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
	return userFromProfile(profile), nil
}

func (s *Service) Register(name, email, password string) (*User, error) {
	client, conn, err := dialAuth()
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	resp, err := client.Register(ctx, &platformv1.RegisterRequest{
		Name:     name,
		Email:    email,
		Password: password,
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
	return userFromProfile(profile), nil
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

// RestoreSession validates the shared Koda session from the OS keychain via gRPC,
// refreshing expired access tokens when possible. Falls back to the cached profile
// when the server is unreachable.
func (s *Service) RestoreSession() (*User, error) {
	_, access, refresh, profile, ok := loadSession()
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
		if refresh == "" {
			clearLocalSession()
			return nil, nil
		}
		rRes, rErr := client.RefreshToken(ctx, &platformv1.RefreshTokenRequest{RefreshToken: refresh})
		if rErr != nil {
			if rst, ok := status.FromError(rErr); ok && (rst.Code() == codes.Unavailable || rst.Code() == codes.DeadlineExceeded) {
				return userFromProfile(profile), nil
			}
			clearLocalSession()
			return nil, nil
		}
		tokens := rRes.GetTokens()
		if tokens == nil || tokens.GetAccessToken() == "" {
			clearLocalSession()
			return nil, nil
		}
		_ = saveSession(profile, tokens.GetAccessToken(), tokens.GetRefreshToken())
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
		_, _ = fmt.Fprint(w, `<html><body style="font-family:sans-serif;background:#0A0F1D;color:#F9FAFB;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="color:#F59E0B">Koda Term Sign-In Successful</h2><p>You can close this browser tab and return to Koda Term.</p></div></body></html>`)
		resCh <- cbResult{code: c}
	})

	srv := &http.Server{Handler: mux}
	go func() {
		_ = srv.Serve(listener)
	}()
	defer func() {
		_ = srv.Close()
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
	if resp.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	profile := pbUserToProfile(resp.GetUser())
	tokens := resp.GetTokens()
	if err := saveSession(profile, tokens.GetAccessToken(), tokens.GetRefreshToken()); err != nil {
		return nil, err
	}
	return userFromProfile(profile), nil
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
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return nil, errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	res, err := platformv1.NewAuthServiceClient(conn).ListSessions(ctx, &platformv1.ListSessionsRequest{})
	if err != nil {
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
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = platformv1.NewAuthServiceClient(conn).RevokeSession(ctx, &platformv1.RevokeSessionRequest{
		SessionId: strings.TrimSpace(sessionID),
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

func (s *Service) RevokeAllOtherSessions() error {
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = platformv1.NewAuthServiceClient(conn).RevokeAllOtherSessions(ctx, &platformv1.RevokeAllOtherSessionsRequest{})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

func (s *Service) UpdateProfile(name, timezone, language, theme string) (*User, error) {
	_, accessToken, refreshToken, _, ok := loadSession()
	if !ok || accessToken == "" {
		return nil, errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	res, err := platformv1.NewAuthServiceClient(conn).UpdateProfile(ctx, &platformv1.UpdateProfileRequest{
		Name:     strings.TrimSpace(name),
		Timezone: strings.TrimSpace(timezone),
		Language: strings.TrimSpace(language),
		Theme:    strings.TrimSpace(theme),
	})
	if err != nil {
		return nil, cleanError(err)
	}
	if res.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	profile := pbUserToProfile(res.GetUser())
	if err := saveSession(profile, accessToken, refreshToken); err != nil {
		return nil, err
	}
	return userFromProfile(profile), nil
}

func (s *Service) RequestChangeEmail(newEmail string) error {
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = platformv1.NewAuthServiceClient(conn).RequestChangeEmail(ctx, &platformv1.RequestChangeEmailRequest{
		NewEmail: strings.TrimSpace(newEmail),
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

func (s *Service) VerifyChangeEmail(newEmail, otp string) (*User, error) {
	_, accessToken, refreshToken, _, ok := loadSession()
	if !ok || accessToken == "" {
		return nil, errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	res, err := platformv1.NewAuthServiceClient(conn).VerifyChangeEmail(ctx, &platformv1.VerifyChangeEmailRequest{
		NewEmail: strings.TrimSpace(newEmail),
		Otp:      strings.TrimSpace(otp),
	})
	if err != nil {
		return nil, cleanError(err)
	}
	if res.GetUser() == nil {
		return nil, errors.New("Unexpected response from server.")
	}
	profile := pbUserToProfile(res.GetUser())
	if err := saveSession(profile, accessToken, refreshToken); err != nil {
		return nil, err
	}
	return userFromProfile(profile), nil
}

func (s *Service) ChangePassword(oldPassword, newPassword string) error {
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = platformv1.NewAuthServiceClient(conn).ChangePassword(ctx, &platformv1.ChangePasswordRequest{
		OldPassword: oldPassword,
		NewPassword: newPassword,
	})
	if err != nil {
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
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return nil, errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	res, err := platformv1.NewAuthServiceClient(conn).ListLinkedIdentities(ctx, &platformv1.ListLinkedIdentitiesRequest{})
	if err != nil {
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
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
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

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = client.LinkOAuthIdentity(ctx, &platformv1.LinkOAuthIdentityRequest{
		Provider:     provider,
		Code:         code,
		CodeVerifier: verifier,
		RedirectUri:  redirectURI,
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

func (s *Service) UnlinkOAuthIdentity(provider string) error {
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = platformv1.NewAuthServiceClient(conn).UnlinkOAuthIdentity(ctx, &platformv1.UnlinkOAuthIdentityRequest{
		Provider: strings.ToLower(strings.TrimSpace(provider)),
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}

func (s *Service) SetPassword(newPassword string) error {
	_, accessToken, _, ok := CurrentSession()
	if !ok || accessToken == "" {
		return errors.New("Not signed in.")
	}
	conn, err := DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(withAuth(context.Background(), accessToken), 15*time.Second)
	defer cancel()
	_, err = platformv1.NewAuthServiceClient(conn).SetPassword(ctx, &platformv1.SetPasswordRequest{
		NewPassword: newPassword,
	})
	if err != nil {
		return cleanError(err)
	}
	return nil
}
