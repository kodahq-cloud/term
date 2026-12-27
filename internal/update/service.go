package update

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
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
}

type Service struct {
	clientIDOnce sync.Once
	clientID     string
}

func NewService() *Service {
	return &Service{}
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
	}

	if dl := res.GetDownload(); dl != nil {
		info.DownloadID = dl.GetId()
		info.DownloadURL = dl.GetDownloadUrl()
		info.AssetFileName = dl.GetFileName()
		info.AssetSize = dl.GetFileSizeBytes()
		info.ChecksumSHA256 = dl.GetChecksumSha256()
	}

	return info, nil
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
