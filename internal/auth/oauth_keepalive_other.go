//go:build !android

package auth

func startOAuthKeepAlive() func() {
	return func() {}
}
