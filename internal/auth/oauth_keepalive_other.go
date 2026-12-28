//go:build !android

package auth

import "github.com/kodahq-cloud/core/mobile"

func startOAuthKeepAlive() func() {
	return mobile.StartOAuthKeepAlive("Koda Term")
}
