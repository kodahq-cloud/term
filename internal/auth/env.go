package auth

import (
	"bufio"
	"bytes"
	"os"
	"strings"
)

// LoadEnv applies key=value entries from a local .env file (if present) and
// embeddedEnv bytes into the process environment without overriding variables
// that are already explicitly set. Precedence: OS env > local .env > embedded .env.
func LoadEnv(embeddedEnv []byte) {
	if data, err := os.ReadFile(".env"); err == nil {
		applyEnvBytes(data)
	}
	if len(embeddedEnv) > 0 {
		applyEnvBytes(embeddedEnv)
	}
}

func applyEnvBytes(data []byte) {
	scanner := bufio.NewScanner(bytes.NewReader(data))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if strings.HasPrefix(line, "export ") {
			line = strings.TrimSpace(strings.TrimPrefix(line, "export "))
		}
		key, val, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		if existing, exists := os.LookupEnv(key); exists && strings.TrimSpace(existing) != "" {
			continue
		}
		val = strings.TrimSpace(val)
		if len(val) >= 2 {
			if (val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'') {
				val = val[1 : len(val)-1]
			}
		}
		_ = os.Setenv(key, val)
	}
}
