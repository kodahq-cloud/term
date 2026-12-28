package auth

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadEnvPrecedence(t *testing.T) {
	tmp := t.TempDir()
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(tmp); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	const (
		kOS       = "KODA_TEST_OS"
		kLocal    = "KODA_TEST_LOCAL"
		kEmbedded = "KODA_TEST_EMBEDDED"
	)
	for _, k := range []string{kOS, kLocal, kEmbedded} {
		_ = os.Unsetenv(k)
		t.Cleanup(func() { _ = os.Unsetenv(k) })
	}

	t.Setenv(kOS, "from-os")

	localContent := "# comment\n" +
		kOS + "=from-local\n" +
		"export " + kLocal + "=\"from-local\"\n"
	if err := os.WriteFile(filepath.Join(tmp, ".env"), []byte(localContent), 0o600); err != nil {
		t.Fatal(err)
	}

	embedded := []byte(
		kOS + "=from-embedded\n" +
			kLocal + "=from-embedded\n" +
			kEmbedded + "='from-embedded'\n",
	)

	LoadEnv(embedded)

	if got := os.Getenv(kOS); got != "from-os" {
		t.Fatalf("%s: got %q, want %q", kOS, got, "from-os")
	}
	if got := os.Getenv(kLocal); got != "from-local" {
		t.Fatalf("%s: got %q, want %q", kLocal, got, "from-local")
	}
	if got := os.Getenv(kEmbedded); got != "from-embedded" {
		t.Fatalf("%s: got %q, want %q", kEmbedded, got, "from-embedded")
	}
}
