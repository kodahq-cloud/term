package migration

import (
	"path/filepath"
	"testing"
)

func TestMigrationsUpDownResetForce(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "test.db")

	if err := MigrateUp(dbPath); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	// Running UP again should be a no-op.
	if err := MigrateUp(dbPath); err != nil {
		t.Fatalf("second MigrateUp failed: %v", err)
	}
	if err := MigrateDown(dbPath, 1); err != nil {
		t.Fatalf("MigrateDown(1) failed: %v", err)
	}
	if err := MigrateUp(dbPath); err != nil {
		t.Fatalf("MigrateUp after step down failed: %v", err)
	}
	if err := MigrateReset(dbPath); err != nil {
		t.Fatalf("MigrateReset failed: %v", err)
	}
	if err := MigrateForce(dbPath, 2026122601); err != nil {
		t.Fatalf("MigrateForce failed: %v", err)
	}
}
