package store

import (
	"database/sql"
	"embed"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.up.sql
var migrationsFS embed.FS

type Workspace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Folder struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	ParentID    *string `json:"parentId"`
	Name        string  `json:"name"`
}

type Host struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	FolderID    *string `json:"folderId"`
	Name        string  `json:"name"`
	Host        string  `json:"host"`
	User        string  `json:"user"`
	Port        int     `json:"port"`
	Identity    string  `json:"identity,omitempty"`
	KeychainID  *string `json:"keychainId,omitempty"`
}

type Snippet struct {
	Label string `json:"label"`
	Cmd   string `json:"cmd"`
}

type KeychainItem struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	Kind        string  `json:"kind"` // "private_key" (Key) or "credentials" (Identity)
	Name        string  `json:"name"`
	Username    string  `json:"username,omitempty"`
	Password    string  `json:"password,omitempty"`
	PrivateKey  string  `json:"privateKey,omitempty"`
	PublicKey   string  `json:"publicKey,omitempty"`
	KeyType     string  `json:"keyType,omitempty"`
	Passphrase  string  `json:"passphrase,omitempty"`
	LinkedKeyID *string `json:"linkedKeyId,omitempty"`
	CreatedAt   string  `json:"createdAt,omitempty"`
	UpdatedAt   string  `json:"updatedAt,omitempty"`
}

type GeneratedKeyPair struct {
	KeyType    string `json:"keyType"`
	PrivateKey string `json:"privateKey"`
	PublicKey  string `json:"publicKey"`
}

type Service struct {
	db *sql.DB
}

func dbPath() (string, error) {
	cfgDir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(cfgDir, "cloud.kodahq.term")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(dir, "koda-term.db"), nil
}

func NewService() (*Service, error) {
	path, err := dbPath()
	if err != nil {
		return nil, fmt.Errorf("resolve db path: %w", err)
	}
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)

	if err := runMigrations(db); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("run migrations: %w", err)
	}
	return &Service{db: db}, nil
}

func (s *Service) Close() error {
	if s.db == nil {
		return nil
	}
	return s.db.Close()
}

func runMigrations(db *sql.DB) error {
	if _, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS _koda_migrations (
			version INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL DEFAULT (datetime('now'))
		)
	`); err != nil {
		return err
	}

	type migration struct {
		version int
		file    string
		check   func() bool
	}

	hasTable := func(name string) bool {
		var found string
		err := db.QueryRow(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, name).Scan(&found)
		return err == nil && found == name
	}

	migrations := []migration{
		{
			version: 1,
			file:    "migrations/0001_create_workspaces.up.sql",
			check:   func() bool { return hasTable("workspaces") },
		},
		{
			version: 2,
			file:    "migrations/0002_create_folders.up.sql",
			check:   func() bool { return hasTable("folders") },
		},
		{
			version: 3,
			file:    "migrations/0003_create_hosts.up.sql",
			check:   func() bool { return hasTable("hosts") },
		},
		{
			version: 4,
			file:    "migrations/0004_create_snippets.up.sql",
			check:   func() bool { return hasTable("snippets") },
		},
		{
			version: 5,
			file:    "migrations/0005_create_keychain_items.up.sql",
			check:   func() bool { return hasTable("keychain_items") },
		},
	}

	for _, m := range migrations {
		var count int
		if err := db.QueryRow(`SELECT COUNT(1) FROM _koda_migrations WHERE version=?`, m.version).Scan(&count); err != nil {
			return err
		}
		if count > 0 {
			continue
		}
		// If the DB was previously created by tauri-plugin-sql, mark as applied instead of re-running ALTER/INSERT.
		if m.check() {
			if _, err := db.Exec(`INSERT OR IGNORE INTO _koda_migrations (version) VALUES (?)`, m.version); err != nil {
				return err
			}
			continue
		}
		sqlBytes, err := migrationsFS.ReadFile(m.file)
		if err != nil {
			return err
		}
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(string(sqlBytes)); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("migration %d: %w", m.version, err)
		}
		if _, err := tx.Exec(`INSERT INTO _koda_migrations (version) VALUES (?)`, m.version); err != nil {
			_ = tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

// ---- workspaces ----

func (s *Service) ListWorkspaces() ([]Workspace, error) {
	rows, err := s.db.Query(`SELECT id, name FROM workspaces ORDER BY created_at, name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Workspace, 0)
	for rows.Next() {
		var w Workspace
		if err := rows.Scan(&w.ID, &w.Name); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *Service) InsertWorkspace(w Workspace) error {
	_, err := s.db.Exec(`INSERT INTO workspaces (id, name) VALUES (?, ?)`, w.ID, w.Name)
	return err
}

func (s *Service) RenameWorkspace(id, name string) error {
	_, err := s.db.Exec(`UPDATE workspaces SET name = ? WHERE id = ?`, name, id)
	return err
}

// ---- folders ----

func (s *Service) ListFolders(workspaceID string) ([]Folder, error) {
	rows, err := s.db.Query(
		`SELECT id, workspace_id, parent_id, name FROM folders WHERE workspace_id = ? ORDER BY name COLLATE NOCASE`,
		workspaceID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Folder, 0)
	for rows.Next() {
		var f Folder
		var parent sql.NullString
		if err := rows.Scan(&f.ID, &f.WorkspaceID, &parent, &f.Name); err != nil {
			return nil, err
		}
		if parent.Valid {
			p := parent.String
			f.ParentID = &p
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *Service) InsertFolder(f Folder) error {
	var parent any
	if f.ParentID != nil && *f.ParentID != "" {
		parent = *f.ParentID
	}
	_, err := s.db.Exec(
		`INSERT INTO folders (id, workspace_id, parent_id, name) VALUES (?, ?, ?, ?)`,
		f.ID, f.WorkspaceID, parent, f.Name,
	)
	return err
}

func (s *Service) DeleteFolder(id string) error {
	_, err := s.db.Exec(`DELETE FROM folders WHERE id = ?`, id)
	return err
}

// ---- hosts ----

func (s *Service) ListHosts(workspaceID string) ([]Host, error) {
	rows, err := s.db.Query(
		`SELECT id, workspace_id, folder_id, name, host, user, port, identity, keychain_id FROM hosts WHERE workspace_id = ? ORDER BY name COLLATE NOCASE`,
		workspaceID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Host, 0)
	for rows.Next() {
		var h Host
		var folder sql.NullString
		var identity sql.NullString
		var keychainID sql.NullString
		if err := rows.Scan(&h.ID, &h.WorkspaceID, &folder, &h.Name, &h.Host, &h.User, &h.Port, &identity, &keychainID); err != nil {
			return nil, err
		}
		if folder.Valid {
			f := folder.String
			h.FolderID = &f
		}
		if identity.Valid {
			h.Identity = identity.String
		}
		if keychainID.Valid && keychainID.String != "" {
			k := keychainID.String
			h.KeychainID = &k
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

func (s *Service) InsertHost(h Host) error {
	var folder any
	if h.FolderID != nil && *h.FolderID != "" {
		folder = *h.FolderID
	}
	var identity any
	if h.Identity != "" {
		identity = h.Identity
	}
	var keychainID any
	if h.KeychainID != nil && *h.KeychainID != "" {
		keychainID = *h.KeychainID
	}
	_, err := s.db.Exec(
		`INSERT INTO hosts (id, workspace_id, folder_id, name, host, user, port, identity, keychain_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		h.ID, h.WorkspaceID, folder, h.Name, h.Host, h.User, h.Port, identity, keychainID,
	)
	return err
}

func (s *Service) UpdateHost(h Host) error {
	var folder any
	if h.FolderID != nil && *h.FolderID != "" {
		folder = *h.FolderID
	}
	var identity any
	if h.Identity != "" {
		identity = h.Identity
	}
	var keychainID any
	if h.KeychainID != nil && *h.KeychainID != "" {
		keychainID = *h.KeychainID
	}
	_, err := s.db.Exec(
		`UPDATE hosts SET folder_id = ?, name = ?, host = ?, user = ?, port = ?, identity = ?, keychain_id = ? WHERE id = ?`,
		folder, h.Name, h.Host, h.User, h.Port, identity, keychainID, h.ID,
	)
	return err
}

func (s *Service) DeleteHost(id string) error {
	_, err := s.db.Exec(`DELETE FROM hosts WHERE id = ?`, id)
	return err
}

// ---- snippets ----

func (s *Service) ListSnippets() ([]Snippet, error) {
	rows, err := s.db.Query(`SELECT label, cmd FROM snippets ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Snippet, 0)
	for rows.Next() {
		var sn Snippet
		if err := rows.Scan(&sn.Label, &sn.Cmd); err != nil {
			return nil, err
		}
		out = append(out, sn)
	}
	return out, rows.Err()
}

// ---- keychain ----

func (s *Service) ListKeychainItems(workspaceID string) ([]KeychainItem, error) {
	rows, err := s.db.Query(
		`SELECT id, workspace_id, kind, name, username, password, private_key, public_key, key_type, passphrase, linked_key_id, created_at, updated_at
		 FROM keychain_items
		 WHERE workspace_id = ?
		 ORDER BY name COLLATE NOCASE`,
		workspaceID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]KeychainItem, 0)
	for rows.Next() {
		var item KeychainItem
		var linked sql.NullString
		if err := rows.Scan(
			&item.ID, &item.WorkspaceID, &item.Kind, &item.Name,
			&item.Username, &item.Password, &item.PrivateKey,
			&item.PublicKey, &item.KeyType, &item.Passphrase, &linked,
			&item.CreatedAt, &item.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if linked.Valid && linked.String != "" {
			l := linked.String
			item.LinkedKeyID = &l
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Service) InsertKeychainItem(item KeychainItem) error {
	var linked any
	if item.LinkedKeyID != nil && *item.LinkedKeyID != "" {
		linked = *item.LinkedKeyID
	}
	_, err := s.db.Exec(
		`INSERT INTO keychain_items (id, workspace_id, kind, name, username, password, private_key, public_key, key_type, passphrase, linked_key_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		item.ID, item.WorkspaceID, item.Kind, item.Name,
		item.Username, item.Password, item.PrivateKey,
		item.PublicKey, item.KeyType, item.Passphrase, linked,
	)
	return err
}

func (s *Service) UpdateKeychainItem(item KeychainItem) error {
	var linked any
	if item.LinkedKeyID != nil && *item.LinkedKeyID != "" {
		linked = *item.LinkedKeyID
	}
	_, err := s.db.Exec(
		`UPDATE keychain_items
		 SET kind = ?, name = ?, username = ?, password = ?, private_key = ?, public_key = ?, key_type = ?, passphrase = ?, linked_key_id = ?, updated_at = datetime('now')
		 WHERE id = ?`,
		item.Kind, item.Name, item.Username, item.Password, item.PrivateKey,
		item.PublicKey, item.KeyType, item.Passphrase, linked, item.ID,
	)
	return err
}

func (s *Service) DeleteKeychainItem(id string) error {
	_, _ = s.db.Exec(`UPDATE hosts SET keychain_id = NULL WHERE keychain_id = ?`, id)
	_, _ = s.db.Exec(`UPDATE keychain_items SET linked_key_id = NULL WHERE linked_key_id = ?`, id)
	_, err := s.db.Exec(`DELETE FROM keychain_items WHERE id = ?`, id)
	return err
}

// GenerateSSHKey generates a new OpenSSH keypair (private + public) using the system ssh-keygen binary.
func (s *Service) GenerateSSHKey(keyType, label, passphrase string) (*GeneratedKeyPair, error) {
	kt := strings.ToUpper(strings.TrimSpace(keyType))
	if kt == "" {
		kt = "ED25519"
	}

	args := []string{"-q", "-N", passphrase, "-C", strings.TrimSpace(label)}
	switch kt {
	case "ED25519":
		args = append(args, "-t", "ed25519")
	case "ECDSA":
		args = append(args, "-t", "ecdsa", "-b", "256")
	case "RSA":
		args = append(args, "-t", "rsa", "-b", "4096")
	default:
		return nil, fmt.Errorf("unsupported key type: %s", keyType)
	}

	dir, err := os.MkdirTemp("", "koda-term-keygen-*")
	if err != nil {
		return nil, fmt.Errorf("create temp dir: %w", err)
	}
	defer os.RemoveAll(dir)

	keyFile := filepath.Join(dir, "id_key")
	args = append(args, "-f", keyFile)

	cmd := exec.Command("ssh-keygen", args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("ssh-keygen failed: %s", msg)
	}

	privBytes, err := os.ReadFile(keyFile)
	if err != nil {
		return nil, fmt.Errorf("read generated private key: %w", err)
	}
	pubBytes, err := os.ReadFile(keyFile + ".pub")
	if err != nil {
		return nil, fmt.Errorf("read generated public key: %w", err)
	}

	return &GeneratedKeyPair{
		KeyType:    kt,
		PrivateKey: strings.TrimSpace(string(privBytes)),
		PublicKey:  strings.TrimSpace(string(pubBytes)),
	}, nil
}

// GetHostByID returns a single host by ID.
func (s *Service) GetHostByID(id string) (*Host, error) {
	var h Host
	var folder, identity, keychainID sql.NullString
	err := s.db.QueryRow(
		`SELECT id, workspace_id, folder_id, name, host, user, port, identity, keychain_id FROM hosts WHERE id = ?`,
		id,
	).Scan(&h.ID, &h.WorkspaceID, &folder, &h.Name, &h.Host, &h.User, &h.Port, &identity, &keychainID)
	if err != nil {
		return nil, err
	}
	if folder.Valid {
		v := folder.String
		h.FolderID = &v
	}
	if identity.Valid {
		h.Identity = identity.String
	}
	if keychainID.Valid && keychainID.String != "" {
		v := keychainID.String
		h.KeychainID = &v
	}
	return &h, nil
}

// GetKeychainItemByID returns a single keychain entry by ID.
func (s *Service) GetKeychainItemByID(id string) (*KeychainItem, error) {
	var item KeychainItem
	var username, password, privKey, pubKey, keyType, passphrase, linkedKeyID, createdAt, updatedAt sql.NullString
	err := s.db.QueryRow(
		`SELECT id, workspace_id, kind, name, username, password, private_key, public_key, key_type, passphrase, linked_key_id, created_at, updated_at
		 FROM keychain_items WHERE id = ?`,
		id,
	).Scan(&item.ID, &item.WorkspaceID, &item.Kind, &item.Name, &username, &password, &privKey, &pubKey, &keyType, &passphrase, &linkedKeyID, &createdAt, &updatedAt)
	if err != nil {
		return nil, err
	}
	item.Username = username.String
	item.Password = password.String
	item.PrivateKey = privKey.String
	item.PublicKey = pubKey.String
	item.KeyType = keyType.String
	item.Passphrase = passphrase.String
	if linkedKeyID.Valid && linkedKeyID.String != "" {
		v := linkedKeyID.String
		item.LinkedKeyID = &v
	}
	item.CreatedAt = createdAt.String
	item.UpdatedAt = updatedAt.String
	return &item, nil
}
