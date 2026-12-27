package crypto

import (
	"strings"
	"testing"
)

func TestGenerateAndNormalizeRecoveryCode(t *testing.T) {
	code, err := GenerateRecoveryCode()
	if err != nil {
		t.Fatalf("GenerateRecoveryCode failed: %v", err)
	}
	if !strings.HasPrefix(code, "KODA-") {
		t.Fatalf("expected KODA- prefix, got %q", code)
	}
	parts := strings.Split(code, "-")
	if len(parts) != 8 {
		t.Fatalf("expected 8 groups, got %d (%q)", len(parts), code)
	}

	norm, err := NormalizeRecoveryCode(strings.ToLower(code))
	if err != nil {
		t.Fatalf("NormalizeRecoveryCode failed: %v", err)
	}
	if len(norm) != 28 {
		t.Fatalf("expected 28 canonical chars, got %d", len(norm))
	}

	// Corrupt a character to verify checksum rejection.
	bad := []byte(code)
	if bad[len(bad)-1] == '0' {
		bad[len(bad)-1] = '1'
	} else {
		bad[len(bad)-1] = '0'
	}
	if _, err := NormalizeRecoveryCode(string(bad)); err == nil {
		t.Fatal("expected checksum error for corrupted recovery code")
	}
}
