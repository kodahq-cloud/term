//go:build android

package auth

import (
	"github.com/wailsapp/wails/v3/pkg/application"
)

// startOAuthKeepAlive starts the Android foreground service while the system
// browser handles OAuth sign-in so Android does not freeze or kill the local
// 127.0.0.1 callback listener before Google redirects back.
func startOAuthKeepAlive() func() {
	application.Android.StartForegroundService(`{"title":"Koda Term","text":"Waiting for Google/GitHub sign-in..."}`)
	return func() {
		application.Android.StopForegroundService()
	}
}
