package main

import (
	"flag"
	"fmt"
	"log"
	"os"

	"github.com/kodahq-cloud/term/internal/store"
	"github.com/kodahq-cloud/term/migration"
)

func main() {
	steps := flag.Int("steps", 1, "Number of migration steps to rollback (for down command)")
	version := flag.Int("version", 0, "Specific migration version to force (for force command)")
	flag.Parse()

	action := "up"
	if flag.NArg() > 0 {
		action = flag.Arg(0)
	}

	dbPath, err := store.DBPath()
	if err != nil {
		log.Fatalf("Failed to resolve database path: %v", err)
	}

	switch action {
	case "up":
		fmt.Println("Running koda-term SQLite database migrations (UP)...")
		if err := migration.MigrateUp(dbPath); err != nil {
			log.Fatalf("SQLite database migration (UP) failed: %v", err)
		}
		fmt.Println("SQLite database migrations (UP) completed successfully.")
	case "down":
		fmt.Printf("Running koda-term SQLite database migrations (DOWN, steps=%d)...\n", *steps)
		if err := migration.MigrateDown(dbPath, *steps); err != nil {
			log.Fatalf("SQLite database migration (DOWN) failed: %v", err)
		}
		fmt.Println("SQLite database migrations (DOWN) completed successfully.")
	case "reset":
		fmt.Println("Resetting koda-term SQLite database migrations (DOWN all -> UP)...")
		if err := migration.MigrateReset(dbPath); err != nil {
			log.Fatalf("SQLite database migration (RESET) failed: %v", err)
		}
		fmt.Println("SQLite database migrations (RESET) completed successfully.")
	case "force":
		if *version <= 0 {
			log.Fatal("Please specify a valid migration version using -version=<version>")
		}
		fmt.Printf("Forcing koda-term SQLite database migration version to %d...\n", *version)
		if err := migration.MigrateForce(dbPath, *version); err != nil {
			log.Fatalf("SQLite database migration (FORCE) failed: %v", err)
		}
		fmt.Println("SQLite database migration version forced successfully.")
	default:
		fmt.Fprintf(os.Stderr, "Unknown migration action: '%s'. Valid actions are 'up', 'down', 'reset', or 'force'.\n", action)
		os.Exit(1)
	}
}
