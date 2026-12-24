package crypto

import (
	"bytes"
	"strings"
	"testing"
)

func TestDEKEncryptDecryptRoundTrip(t *testing.T) {
	dek, err := GenerateDEK()
	if err != nil {
		t.Fatal(err)
	}
	plain := "-----BEGIN OPENSSH PRIVATE KEY-----\nsecret-material\n-----END OPENSSH PRIVATE KEY-----"
	enc, err := EncryptWithDEK(dek, plain)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(enc, cipherPrefix) {
		t.Fatalf("expected prefix %q, got %q", cipherPrefix, enc)
	}
	if enc == plain {
		t.Fatal("ciphertext must not equal plaintext")
	}
	dec, err := DecryptWithDEK(dek, enc)
	if err != nil {
		t.Fatal(err)
	}
	if dec != plain {
		t.Fatalf("expected %q, got %q", plain, dec)
	}

	// Legacy plaintext fallback
	legacy := "legacy-plaintext-password"
	got, err := DecryptWithDEK(dek, legacy)
	if err != nil || got != legacy {
		t.Fatalf("legacy fallback failed: got=%q err=%v", got, err)
	}

	// Empty stays empty
	empty, err := EncryptWithDEK(dek, "")
	if err != nil || empty != "" {
		t.Fatalf("empty encrypt failed: got=%q err=%v", empty, err)
	}
}

func TestRSAWrapUnwrapDEK(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	pub, priv, err := GetOrCreateUserKeyPair("test@kodahq.cloud")
	if err != nil {
		t.Fatal(err)
	}
	dek, err := GenerateDEK()
	if err != nil {
		t.Fatal(err)
	}
	wrapped, err := EncryptDEKWithPublicKey(dek, pub)
	if err != nil {
		t.Fatal(err)
	}
	unwrapped, err := DecryptDEKWithPrivateKey(wrapped, priv)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(dek, unwrapped) {
		t.Fatal("unwrapped DEK does not match original")
	}
}
