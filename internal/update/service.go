package update

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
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

	platformv1 "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"github.com/kodahq-cloud/term/internal/auth"
	"github.com/kodahq-cloud/term/internal/version"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const productCode = "term"

type AppInfo struct {
	Name        string `json:"name"`
	Version     string `json:"version"`
	Product     string `json:"product"`
	PlatformOS  string `json:"platformOS"`
	Arch        string `json:"arch"`
	PackageType string `json:"packageType"`
}

type UpdateInfo struct {
	HasUpdate      bool   `json:"hasUpdate"`
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	ReleaseTitle   string `json:"releaseTitle"`
	ReleaseNotes   string `json:"releaseNotes"`
	DownloadID     string `json:"downloadId"`
	DownloadURL    string `json:"downloadUrl"`
	AssetFileName  string `json:"assetFileName"`
	AssetSize      int64  `json:"assetSize"`
	ChecksumSHA256 string `json:"checksumSha256"`
	PublishedAt    string `json:"publishedAt"`
	PlatformOS     string `json:"platformOS"`
	PlatformArch   string `json:"platformArch"`
	PackageType    string `json:"packageType"`
}

type UpdateProgress struct {
	Status     string  `json:"status"`
	Downloaded int64   `json:"downloaded"`
	Total      int64   `json:"total"`
	Percent    float64 `json:"percent"`
	Error      string  `json:"error,omitempty"`
}

type Service struct {
	clientIDOnce sync.Once
	clientID     string

	httpClient     *http.Client
	mu             sync.RWMutex
	emitter        func(name string, data any)
	quitFn         func()
	verifiedUpdate *UpdateInfo
	isDownloading  bool
	cancelDownload context.CancelFunc
}

func NewService() *Service {
	return &Service{
		httpClient: &http.Client{
			Timeout: 15 * time.Minute,
		},
	}
}

func (s *Service) SetEmitter(fn func(name string, data any)) {
	s.mu.Lock()
	s.emitter = fn
	s.mu.Unlock()
}

func (s *Service) SetQuitFunc(fn func()) {
	s.mu.Lock()
	s.quitFn = fn
	s.mu.Unlock()
}

func (s *Service) emitProgress(p UpdateProgress) {
	s.mu.RLock()
	emit := s.emitter
	s.mu.RUnlock()
	if emit != nil {
		emit("update:progress", p)
	}
}

func detectRuntimeTarget() (platformName, arch, pkgType string) {
	switch runtime.GOOS {
	case "windows":
		platformName = "windows"
		pkgType = "exe"
	case "darwin":
		platformName = "macos"
		pkgType = "dmg"
	default:
		platformName = "linux"
		if os.Getenv("APPIMAGE") != "" {
			pkgType = "appimage"
		} else if _, err := os.Stat("/etc/debian_version"); err == nil {
			pkgType = "deb"
		} else {
			pkgType = "appimage"
		}
	}

	switch runtime.GOARCH {
	case "amd64":
		arch = "x64"
	case "arm64":
		arch = "arm64"
	default:
		arch = runtime.GOARCH
	}

	return platformName, arch, pkgType
}

func (s *Service) GetAppInfo() AppInfo {
	platformName, arch, pkgType := detectRuntimeTarget()
	return AppInfo{
		Name:        "Koda Term",
		Version:     version.CurrentVersion,
		Product:     productCode,
		PlatformOS:  platformName,
		Arch:        arch,
		PackageType: pkgType,
	}
}

func (s *Service) CheckForUpdate() (*UpdateInfo, error) {
	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, fmt.Errorf("failed to connect to update server: %w", err)
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	targetPlatform, targetArch, pkgType := detectRuntimeTarget()
	client := platformv1.NewReleaseServiceClient(conn)
	res, err := client.CheckUpdate(ctx, &platformv1.CheckUpdateRequest{
		CurrentVersion: version.CurrentVersion,
		Platform:       targetPlatform,
		Arch:           targetArch,
		PackageType:    pkgType,
		Product:        productCode,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to check for updates: %w", err)
	}

	info := &UpdateInfo{
		HasUpdate:      res.GetUpdateAvailable(),
		CurrentVersion: version.CurrentVersion,
		LatestVersion:  res.GetLatestVersion(),
		ReleaseTitle:   res.GetTitle(),
		ReleaseNotes:   res.GetChangelog(),
		PublishedAt:    res.GetReleasedAt(),
		PlatformOS:     targetPlatform,
		PlatformArch:   targetArch,
		PackageType:    pkgType,
	}

	if dl := res.GetDownload(); dl != nil {
		info.DownloadID = dl.GetId()
		info.DownloadURL = dl.GetDownloadUrl()
		info.AssetFileName = dl.GetFileName()
		info.AssetSize = dl.GetFileSizeBytes()
		info.ChecksumSHA256 = dl.GetChecksumSha256()
	}

	if info.HasUpdate {
		copied := *info
		s.mu.Lock()
		s.verifiedUpdate = &copied
		s.mu.Unlock()
	}

	return info, nil
}

func (s *Service) resolveVerifiedUpdate(ctx context.Context, requestedVersion string) (*UpdateInfo, error) {
	s.mu.RLock()
	cached := s.verifiedUpdate
	s.mu.RUnlock()

	if cached != nil && cached.HasUpdate && (requestedVersion == "" || cached.LatestVersion == requestedVersion) {
		copied := *cached
		return &copied, nil
	}

	fresh, err := s.CheckForUpdate()
	if err != nil {
		return nil, fmt.Errorf("failed to verify update metadata with release server: %w", err)
	}
	if fresh == nil || !fresh.HasUpdate {
		return nil, errors.New("no verified update is available from release server")
	}
	_ = ctx
	copied := *fresh
	return &copied, nil
}

// DownloadAndInstallUpdate verifies update metadata, downloads the package into a private
// temp directory, validates its SHA-256 checksum, and launches the installer (matches koda-api).
// On mobile platforms it falls back to opening the download URL in the system browser.
func (s *Service) DownloadAndInstallUpdate(info UpdateInfo) error {
	if runtime.GOOS == "android" || runtime.GOOS == "ios" {
		return s.OpenDownloadURL(info.DownloadID, info.DownloadURL)
	}

	s.mu.Lock()
	if s.isDownloading {
		s.mu.Unlock()
		return errors.New("download already in progress")
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancelDownload = cancel
	s.isDownloading = true
	httpClient := s.httpClient
	quitFn := s.quitFn
	s.mu.Unlock()

	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Minute}
	}

	defer func() {
		s.mu.Lock()
		s.isDownloading = false
		s.cancelDownload = nil
		s.mu.Unlock()
	}()

	verified, err := s.resolveVerifiedUpdate(ctx, strings.TrimSpace(info.LatestVersion))
	if err != nil {
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}
	info = *verified

	downloadURL := strings.TrimSpace(info.DownloadURL)
	if downloadURL == "" {
		err := errors.New("download URL is empty")
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}
	if err := validateDownloadURL(downloadURL); err != nil {
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}

	expectedChecksum := strings.ToLower(strings.TrimSpace(info.ChecksumSHA256))
	if !isValidSHA256Hex(expectedChecksum) {
		err := errors.New("update checksum (SHA-256) is required and must be a valid 64-character hex string")
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}

	if strings.TrimSpace(info.DownloadID) != "" {
		go func(id string) {
			conn, err := auth.DialGRPC()
			if err != nil {
				return
			}
			defer func() { _ = conn.Close() }()
			trackCtx, trackCancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer trackCancel()
			_, _ = platformv1.NewReleaseServiceClient(conn).TrackReleaseDownload(trackCtx, &platformv1.TrackReleaseDownloadRequest{
				DownloadId: id,
			})
		}(strings.TrimSpace(info.DownloadID))
	}

	fileName := filepath.Base(strings.TrimSpace(info.AssetFileName))
	if fileName == "" || fileName == "." || fileName == "/" {
		fileName = "koda-term-update"
	}
	tmpDir, err := os.MkdirTemp("", "koda-term-update-*")
	if err != nil {
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return fmt.Errorf("failed to create private update directory: %w", err)
	}
	destPath := filepath.Join(tmpDir, fmt.Sprintf("koda-term-update-%s-%s", sanitizeFilePart(info.LatestVersion), sanitizeFilePart(fileName)))

	s.emitProgress(UpdateProgress{
		Status: "downloading",
		Total:  info.AssetSize,
	})

	if err := s.downloadFile(ctx, httpClient, downloadURL, destPath, info.AssetSize); err != nil {
		_ = os.RemoveAll(tmpDir)
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}

	s.emitProgress(UpdateProgress{
		Status:  "verifying",
		Percent: 100,
	})

	actual, err := computeFileSHA256(destPath)
	if err != nil {
		_ = os.RemoveAll(tmpDir)
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return fmt.Errorf("failed to verify checksum: %w", err)
	}
	if !strings.EqualFold(actual, expectedChecksum) {
		_ = os.RemoveAll(tmpDir)
		errMsg := fmt.Sprintf("checksum mismatch: expected %s, got %s", expectedChecksum, actual)
		s.emitProgress(UpdateProgress{Status: "error", Error: errMsg})
		return errors.New(errMsg)
	}

	s.emitProgress(UpdateProgress{
		Status:  "installing",
		Percent: 100,
	})

	if err := installUpdateFile(destPath, info); err != nil {
		_ = os.RemoveAll(tmpDir)
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}

	s.emitProgress(UpdateProgress{
		Status:  "completed",
		Percent: 100,
	})

	if quitFn != nil {
		go func() {
			time.Sleep(500 * time.Millisecond)
			quitFn()
		}()
	}

	return nil
}

func (s *Service) CancelDownload() {
	s.mu.Lock()
	cancel := s.cancelDownload
	s.isDownloading = false
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (s *Service) downloadFile(ctx context.Context, httpClient *http.Client, downloadURL, destPath string, expectedSize int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadURL, nil)
	if err != nil {
		return fmt.Errorf("invalid download request: %w", err)
	}
	req.Header.Set("User-Agent", "Koda-Term-Desktop/"+version.CurrentVersion)
	req.Header.Set("Accept", "application/octet-stream")

	resp, err := httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("failed to download update: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("download server returned HTTP %d", resp.StatusCode)
	}

	totalBytes := resp.ContentLength
	if totalBytes <= 0 && expectedSize > 0 {
		totalBytes = expectedSize
	}

	out, err := os.OpenFile(destPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("failed to create temp update file: %w", err)
	}
	defer out.Close()

	buf := make([]byte, 32*1024)
	var downloaded int64
	lastEmit := time.Now()

	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, writeErr := out.Write(buf[:n]); writeErr != nil {
				return fmt.Errorf("failed to write update file: %w", writeErr)
			}
			downloaded += int64(n)

			if time.Since(lastEmit) >= 100*time.Millisecond || readErr == io.EOF {
				var pct float64
				if totalBytes > 0 {
					pct = float64(downloaded) / float64(totalBytes) * 100
					if pct > 100 {
						pct = 100
					}
				}
				s.emitProgress(UpdateProgress{
					Status:     "downloading",
					Downloaded: downloaded,
					Total:      totalBytes,
					Percent:    pct,
				})
				lastEmit = time.Now()
			}
		}
		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			return fmt.Errorf("download interrupted: %w", readErr)
		}
	}

	return nil
}

func computeFileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func validateDownloadURL(rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Host == "" {
		return errors.New("invalid update download URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme == "https" {
		return nil
	}
	if scheme == "http" {
		host := parsed.Hostname()
		if host == "localhost" {
			return nil
		}
		if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
			return nil
		}
	}
	return errors.New("update download URL must use https")
}

func isValidSHA256Hex(s string) bool {
	if len(s) != 64 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func sanitizeFilePart(s string) string {
	s = strings.ReplaceAll(s, "/", "_")
	s = strings.ReplaceAll(s, "\\", "_")
	s = strings.ReplaceAll(s, "..", "_")
	return s
}

func installUpdateFile(filePath string, info UpdateInfo) error {
	pkgType := strings.ToLower(strings.TrimSpace(info.PackageType))
	if pkgType == "" {
		ext := strings.ToLower(filepath.Ext(filePath))
		pkgType = strings.TrimPrefix(ext, ".")
	}

	switch runtime.GOOS {
	case "windows":
		if pkgType == "msi" {
			return exec.Command("msiexec", "/i", filePath).Start()
		}
		return exec.Command(filePath).Start()
	case "darwin":
		if pkgType == "dmg" {
			return installMacOSDMG(filePath)
		}
		return exec.Command("open", filePath).Start()
	case "linux":
		if appImagePath := os.Getenv("APPIMAGE"); appImagePath != "" && (pkgType == "appimage" || strings.HasSuffix(strings.ToLower(filePath), ".appimage")) {
			return replaceAndRestartAppImage(filePath, appImagePath)
		}
		if pkgType == "deb" {
			if _, err := exec.LookPath("pkexec"); err == nil {
				return exec.Command("pkexec", "dpkg", "-i", filePath).Start()
			}
		}
		return exec.Command("xdg-open", filePath).Start()
	default:
		return fmt.Errorf("unsupported operating system: %s", runtime.GOOS)
	}
}

func installMacOSDMG(dmgPath string) error {
	mountDir, err := os.MkdirTemp("", "koda-term-dmg-*")
	if err != nil {
		return exec.Command("open", dmgPath).Start()
	}
	defer os.RemoveAll(mountDir)

	if err := exec.Command("hdiutil", "attach", "-nobrowse", "-quiet", "-mountpoint", mountDir, dmgPath).Run(); err != nil {
		return exec.Command("open", dmgPath).Start()
	}
	defer func() {
		_ = exec.Command("hdiutil", "detach", "-quiet", mountDir).Run()
	}()

	entries, err := os.ReadDir(mountDir)
	if err != nil {
		return exec.Command("open", dmgPath).Start()
	}

	var appBundleName string
	for _, e := range entries {
		if e.IsDir() && strings.HasSuffix(e.Name(), ".app") {
			appBundleName = e.Name()
			break
		}
	}
	if appBundleName == "" {
		return exec.Command("open", dmgPath).Start()
	}

	srcApp := filepath.Join(mountDir, appBundleName)
	dstApp := filepath.Join("/Applications", appBundleName)
	_ = os.RemoveAll(dstApp)
	if err := exec.Command("cp", "-R", srcApp, dstApp).Run(); err != nil {
		return exec.Command("open", dmgPath).Start()
	}

	return exec.Command("open", "-n", dstApp).Start()
}

func replaceAndRestartAppImage(downloadedPath, targetAppImage string) error {
	if err := os.Chmod(downloadedPath, 0o755); err != nil {
		return fmt.Errorf("failed to mark AppImage executable: %w", err)
	}

	tmpTarget := targetAppImage + ".new"
	src, err := os.Open(downloadedPath)
	if err != nil {
		return err
	}
	dst, err := os.OpenFile(tmpTarget, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		src.Close()
		return err
	}
	_, copyErr := io.Copy(dst, src)
	src.Close()
	dst.Close()
	if copyErr != nil {
		_ = os.Remove(tmpTarget)
		return copyErr
	}

	if err := os.Rename(tmpTarget, targetAppImage); err != nil {
		_ = os.Remove(tmpTarget)
		return err
	}

	return exec.Command(targetAppImage).Start()
}

func (s *Service) OpenDownloadURL(downloadID, rawURL string) error {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return fmt.Errorf("download URL is empty")
	}
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return fmt.Errorf("invalid download URL")
	}

	// Best-effort download tracking.
	if strings.TrimSpace(downloadID) != "" {
		go func(id string) {
			conn, err := auth.DialGRPC()
			if err != nil {
				return
			}
			defer func() { _ = conn.Close() }()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, _ = platformv1.NewReleaseServiceClient(conn).TrackReleaseDownload(ctx, &platformv1.TrackReleaseDownloadRequest{
				DownloadId: id,
			})
		}(strings.TrimSpace(downloadID))
	}

	return openBrowser(rawURL)
}

func (s *Service) RecordDesktopHeartbeat(ctx context.Context) error {
	conn, err := auth.DialGRPC()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	_, err = platformv1.NewReleaseServiceClient(conn).RecordDesktopHeartbeat(ctx, &platformv1.RecordDesktopHeartbeatRequest{
		ClientId:   s.getOrCreateClientID(),
		AppVersion: version.CurrentVersion,
		Platform:   runtime.GOOS,
	})
	return err
}

func (s *Service) getOrCreateClientID() string {
	s.clientIDOnce.Do(func() {
		if configDir, err := os.UserConfigDir(); err == nil && configDir != "" {
			idPath := filepath.Join(configDir, "koda-term", "client_id")
			if data, err := os.ReadFile(idPath); err == nil {
				if existing := strings.TrimSpace(string(data)); existing != "" {
					s.clientID = existing
					return
				}
			}
			newID := generateRandomHexID()
			if err := os.MkdirAll(filepath.Dir(idPath), 0o755); err == nil {
				_ = os.WriteFile(idPath, []byte(newID), 0o600)
			}
			s.clientID = newID
			return
		}
		s.clientID = generateRandomHexID()
	})
	return s.clientID
}

func generateRandomHexID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func openBrowser(rawURL string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "android", "ios":
		application.Mobile.OpenURL(rawURL)
		return nil
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", rawURL)
	case "darwin":
		cmd = exec.Command("open", rawURL)
	default:
		cmd = exec.Command("xdg-open", rawURL)
	}
	return cmd.Start()
}
