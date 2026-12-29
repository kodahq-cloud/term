package main

import (
	"context"
	"embed"
	"log"
	"os"
	"runtime"
	"time"

	"github.com/kodahq-cloud/term/internal/auth"
	"github.com/kodahq-cloud/term/internal/billing"
	"github.com/kodahq-cloud/term/internal/portfwd"
	"github.com/kodahq-cloud/term/internal/pty"
	"github.com/kodahq-cloud/term/internal/sftp"
	"github.com/kodahq-cloud/term/internal/store"
	"github.com/kodahq-cloud/term/internal/sync"
	"github.com/kodahq-cloud/term/internal/update"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

//go:embed .env
var envFS embed.FS

func getEmbeddedEnv() []byte {
	if data, err := envFS.ReadFile(".env"); err == nil {
		return data
	}
	return nil
}

func init() {
	if runtime.GOOS == "linux" {
		// Prevent WebKitGTK / Wayland protocol error 71 and EGL/Zink crashes on WSL2.
		if os.Getenv("WEBKIT_DISABLE_DMABUF_RENDERER") == "" {
			_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
		}
		if os.Getenv("WSL_DISTRO_NAME") != "" {
			if os.Getenv("GDK_BACKEND") == "" {
				_ = os.Setenv("GDK_BACKEND", "x11")
			}
			if os.Getenv("XCURSOR_THEME") == "" {
				_ = os.Setenv("XCURSOR_THEME", "Adwaita")
			}
			if os.Getenv("XCURSOR_SIZE") == "" {
				_ = os.Setenv("XCURSOR_SIZE", "24")
			}
		}
	}
}

func main() {
	auth.LoadEnv(getEmbeddedEnv())

	storeSvc, err := store.NewService()
	if err != nil {
		log.Fatalf("failed to initialize database: %v", err)
	}
	defer func() {
		_ = storeSvc.Close()
	}()

	authSvc := auth.NewService()
	ptySvc := pty.NewService(storeSvc)
	sftpSvc := sftp.NewService(storeSvc)
	defer sftpSvc.Close()
	portfwdSvc := portfwd.NewService(storeSvc)
	defer portfwdSvc.Close()
	syncSvc := sync.NewService(storeSvc)
	updateSvc := update.NewService()
	billingSvc := billing.NewService()

	wailsApp := application.New(application.Options{
		Name:        "Koda Term",
		Description: "Koda Term - fast, minimal SSH terminal client",
		Icon:        appIcon,
		Linux: application.LinuxOptions{
			ProgramName:   "koda-term",
			ApplicationID: "cloud.kodahq.term",
		},
		Services: []application.Service{
			application.NewService(authSvc),
			application.NewService(storeSvc),
			application.NewService(ptySvc),
			application.NewService(sftpSvc),
			application.NewService(portfwdSvc),
			application.NewService(syncSvc),
			application.NewService(updateSvc),
			application.NewService(billingSvc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	authSvc.SetBrowserOpener(func(rawURL string) error {
		return wailsApp.Browser.OpenURL(rawURL)
	})
	authSvc.SetEmitter(func(name string, data any) {
		wailsApp.Event.Emit(name, data)
	})
	ptySvc.SetEmitter(func(name string, data any) {
		wailsApp.Event.Emit(name, data)
	})
	portfwdSvc.SetEmitter(func(name string, data any) {
		wailsApp.Event.Emit(name, data)
	})
	syncSvc.SetEmitter(func(name string, data any) {
		wailsApp.Event.Emit(name, data)
	})
	updateSvc.SetEmitter(func(name string, data any) {
		wailsApp.Event.Emit(name, data)
	})
	updateSvc.SetQuitFunc(func() {
		wailsApp.Quit()
	})

	// Periodically report desktop presence for admin active/online analytics
	heartbeatCtx, stopHeartbeat := context.WithCancel(context.Background())
	defer stopHeartbeat()
	syncSvc.StartAutoSync(heartbeatCtx)
	defer syncSvc.StopAutoSync()
	go func() {
		send := func() {
			ctx, cancel := context.WithTimeout(heartbeatCtx, 10*time.Second)
			defer cancel()
			_ = updateSvc.RecordDesktopHeartbeat(ctx)
		}
		send()
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-heartbeatCtx.Done():
				return
			case <-ticker.C:
				send()
			}
		}
	}()

	wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Koda Term",
		Width:            1200,
		Height:           760,
		MinWidth:         720,
		MinHeight:        480,
		Frameless:        true,
		StartState:       application.WindowStateMaximised,
		BackgroundColour: application.NewRGB(10, 15, 29),
		URL:              "/",
		Linux: application.LinuxWindow{
			Icon: appIcon,
		},
	})

	if err := wailsApp.Run(); err != nil {
		log.Fatalf("application runtime error: %v", err)
	}
}
