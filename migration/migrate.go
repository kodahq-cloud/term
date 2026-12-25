package migration

import (
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"log"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database/sqlite3"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	_ "modernc.org/sqlite"
)

//go:embed *.sql
var MigrationFS embed.FS

// legacyVersionMap maps old sequential migration versions (1..8) to timestamped versions.
var legacyVersionMap = map[int]int{
	1: 2026122401,
	2: 2026122402,
	3: 2026122403,
	4: 2026122404,
	5: 2026122405,
	6: 2026122406,
	7: 2026122407,
	8: 2026122601,
}

// RunMigrations executes SQLite database migrations using embedded SQL scripts (alias to MigrateUp).
func RunMigrations(dbPath string) error {
	return MigrateUp(dbPath)
}

func getMigrateInstance(dbPath string) (*migrate.Migrate, *sql.DB, error) {
	db, err := sql.Open("sqlite", dbPath+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, nil, fmt.Errorf("failed to open sqlite database: %w", err)
	}
	db.SetMaxOpenConns(1)

	driver, err := iofs.New(MigrationFS, ".")
	if err != nil {
		_ = db.Close()
		return nil, nil, fmt.Errorf("failed to create migration iofs driver: %w", err)
	}

	dbInstance, err := sqlite3.WithInstance(db, &sqlite3.Config{})
	if err != nil {
		_ = db.Close()
		return nil, nil, fmt.Errorf("failed to create sqlite migration driver instance: %w", err)
	}

	m, err := migrate.NewWithInstance("iofs", driver, "sqlite3", dbInstance)
	if err != nil {
		_ = db.Close()
		return nil, nil, fmt.Errorf("failed to initialize migrate instance: %w", err)
	}
	return m, db, nil
}

// adoptLegacyVersion upgrades databases tracked with _koda_migrations or old sequential versions (1..8).
func adoptLegacyVersion(db *sql.DB, m *migrate.Migrate) error {
	var hasLegacy, hasSchemaMigrations int
	_ = db.QueryRow(`SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name='_koda_migrations'`).Scan(&hasLegacy)
	_ = db.QueryRow(`SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name='schema_migrations'`).Scan(&hasSchemaMigrations)

	if hasSchemaMigrations > 0 {
		var ver int
		if err := db.QueryRow(`SELECT COALESCE(version, 0) FROM schema_migrations LIMIT 1`).Scan(&ver); err == nil {
			if mapped, ok := legacyVersionMap[ver]; ok {
				if err := m.Force(mapped); err != nil {
					return fmt.Errorf("remap legacy schema_migrations version %d to %d: %w", ver, mapped, err)
				}
			}
		}
		return nil
	}

	if hasLegacy > 0 {
		var maxVer int
		if err := db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM _koda_migrations`).Scan(&maxVer); err == nil {
			if mapped, ok := legacyVersionMap[maxVer]; ok {
				if err := m.Force(mapped); err != nil {
					return fmt.Errorf("seed schema_migrations from legacy version %d: %w", maxVer, err)
				}
			}
		}
	}
	return nil
}

// MigrateUp applies all pending SQLite migrations.
func MigrateUp(dbPath string) error {
	m, db, err := getMigrateInstance(dbPath)
	if err != nil {
		return err
	}
	defer func() {
		_, _ = m.Close()
		_ = db.Close()
	}()

	if err := adoptLegacyVersion(db, m); err != nil {
		return err
	}

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("failed to run sqlite database migrations: %w", err)
	}

	log.Printf("SQLite database migrations (UP) executed successfully: %s", dbPath)
	return nil
}

// MigrateDown rolls back SQLite migrations. If steps > 0, it rolls back that many steps, otherwise rolls back all.
func MigrateDown(dbPath string, steps int) error {
	m, db, err := getMigrateInstance(dbPath)
	if err != nil {
		return err
	}
	defer func() {
		_, _ = m.Close()
		_ = db.Close()
	}()

	if steps > 0 {
		if err := m.Steps(-steps); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			return fmt.Errorf("failed to rollback sqlite database migrations: %w", err)
		}
	} else {
		if err := m.Down(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			return fmt.Errorf("failed to rollback sqlite database migrations: %w", err)
		}
	}

	log.Printf("SQLite database migrations (DOWN, steps=%d) executed successfully: %s", steps, dbPath)
	return nil
}

// MigrateReset rolls back all SQLite migrations and reapplies them.
func MigrateReset(dbPath string) error {
	if err := MigrateDown(dbPath, 0); err != nil {
		return fmt.Errorf("failed to rollback sqlite database migrations during reset: %w", err)
	}
	if err := MigrateUp(dbPath); err != nil {
		return fmt.Errorf("failed to reapply sqlite database migrations during reset: %w", err)
	}

	log.Printf("SQLite database migrations (RESET) executed successfully: %s", dbPath)
	return nil
}

// MigrateForce sets the version in the database without running migrations.
func MigrateForce(dbPath string, version int) error {
	m, db, err := getMigrateInstance(dbPath)
	if err != nil {
		return err
	}
	defer func() {
		_, _ = m.Close()
		_ = db.Close()
	}()

	if err := m.Force(version); err != nil {
		return fmt.Errorf("failed to force sqlite migration version to %d: %w", version, err)
	}

	log.Printf("SQLite database migration version forced to %d: %s", version, dbPath)
	return nil
}
