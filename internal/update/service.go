package update

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/kodahq-cloud/core/mobile"
	"github.com/kodahq-cloud/core/updater"
	platformv1 "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"github.com/kodahq-cloud/term/internal/auth"
	"github.com/kodahq-cloud/term/internal/version"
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

type UpdateProgress = updater.Progress

type Service struct {
	clientIDOnce sync.Once
	clientID     string

	httpClient       *http.Client
	mu               sync.RWMutex
	emitter          func(name string, data any)
	quitFn           func()
	verifiedUpdate   *UpdateInfo
	isDownloading    bool
	cancelDownload   context.CancelFunc
	downloadedTarget string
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

func (s *Service) GetAppInfo() AppInfo {
	platformName, arch, pkgType := updater.DetectRuntimeTarget()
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
	conn, err := auth.SharedGRPC()
	if err != nil {
		return nil, fmt.Errorf("failed to connect to update server: %w", err)
	}

	targetPlatform, targetArch, pkgType := updater.DetectRuntimeTarget()
	client := platformv1.NewReleaseServiceClient(conn)
	req := &platformv1.CheckUpdateRequest{
		CurrentVersion: version.CurrentVersion,
		Platform:       targetPlatform,
		Arch:           targetArch,
		PackageType:    pkgType,
		Product:        productCode,
	}

	var res *platformv1.CheckUpdateResponse
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt) * 400 * time.Millisecond)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		res, err = client.CheckUpdate(ctx, req)
		cancel()
		if err == nil {
			break
		}
		lower := strings.ToLower(err.Error())
		if !strings.Contains(lower, "unavailable") &&
			!strings.Contains(lower, "connection reset") &&
			!strings.Contains(lower, "eof") {
			break
		}
	}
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

func (s *Service) resolveVerifiedUpdate(requestedVersion string) (*UpdateInfo, error) {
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
	copied := *fresh
	return &copied, nil
}

// DownloadAndStage verifies update metadata, downloads the package into a private temp directory,
// validates its SHA-256 checksum, and returns the staged path for ApplyUpdate.
// On mobile platforms it opens the download URL in the system browser.
func (s *Service) DownloadAndStage(info UpdateInfo) (string, error) {
	if mobile.IsMobile() {
		if err := s.OpenDownloadURL(info.DownloadID, info.DownloadURL); err != nil {
			s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
			return "", err
		}
		s.emitProgress(UpdateProgress{Status: "completed", Percent: 100})
		return info.DownloadURL, nil
	}

	s.mu.Lock()
	if s.isDownloading {
		s.mu.Unlock()
		return "", errors.New("download already in progress")
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancelDownload = cancel
	s.isDownloading = true
	s.downloadedTarget = ""
	httpClient := s.httpClient
	s.mu.Unlock()

	defer func() {
		cancel()
		s.mu.Lock()
		s.isDownloading = false
		s.cancelDownload = nil
		s.mu.Unlock()
	}()

	verified, err := s.resolveVerifiedUpdate(strings.TrimSpace(info.LatestVersion))
	if err != nil {
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return "", err
	}
	info = *verified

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

	destPath, err := updater.DownloadAndStage(ctx, httpClient, updater.StageRequest{
		AppDirName:     "koda-term",
		LatestVersion:  info.LatestVersion,
		DownloadURL:    info.DownloadURL,
		AssetFileName:  info.AssetFileName,
		ExpectedSize:   info.AssetSize,
		ExpectedSHA256: info.ChecksumSHA256,
		UserAgent:      "Koda-Term-Desktop/" + version.CurrentVersion,
	}, s.emitProgress)
	if err != nil {
		return "", err
	}

	s.mu.Lock()
	s.downloadedTarget = destPath
	s.mu.Unlock()

	return destPath, nil
}

// ApplyUpdate launches the staged installer and quits the current process.
func (s *Service) ApplyUpdate(filePath string) error {
	if mobile.IsMobile() {
		return nil
	}

	s.mu.Lock()
	targetPath := strings.TrimSpace(filePath)
	if targetPath == "" {
		targetPath = s.downloadedTarget
	}
	var pkgType string
	if s.verifiedUpdate != nil {
		pkgType = s.verifiedUpdate.PackageType
	}
	quitFn := s.quitFn
	s.mu.Unlock()

	if targetPath == "" {
		return errors.New("no downloaded update found to apply")
	}
	if _, err := os.Stat(targetPath); err != nil {
		return fmt.Errorf("update file not found at %s: %w", targetPath, err)
	}

	s.emitProgress(UpdateProgress{Status: "installing", Percent: 100})

	if err := updater.InstallUpdateFile(targetPath, pkgType, "koda-term"); err != nil {
		s.emitProgress(UpdateProgress{Status: "error", Error: err.Error()})
		return err
	}

	s.emitProgress(UpdateProgress{Status: "completed", Percent: 100})

	if quitFn != nil {
		go func() {
			time.Sleep(500 * time.Millisecond)
			quitFn()
		}()
	}

	return nil
}

// DownloadAndInstallUpdate runs the standardized 2-step flow (DownloadAndStage + ApplyUpdate)
// for backwards compatibility with existing callers.
func (s *Service) DownloadAndInstallUpdate(info UpdateInfo) error {
	destPath, err := s.DownloadAndStage(info)
	if err != nil {
		return err
	}
	if mobile.IsMobile() {
		return nil
	}
	return s.ApplyUpdate(destPath)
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

	return mobile.OpenURL(rawURL)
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
		s.clientID = updater.GetOrCreateClientID("koda-term")
	})
	return s.clientID
}
