package store

import (
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database/sqlite3"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/kodahq-cloud/term/internal/crypto"
	_ "modernc.org/sqlite"
)

//go:embed migrations/*.up.sql
var migrationsFS embed.FS

type Workspace struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	DEKEncrypted string `json:"dekEncrypted,omitempty"`
	IsSynced     bool   `json:"isSynced,omitempty"`
	Role         string `json:"role,omitempty"`
	Revision     int64  `json:"revision,omitempty"`
	UpdatedAt    string `json:"updatedAt,omitempty"`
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

type TabState struct {
	WorkspaceID string `json:"workspaceId"`
	TabsJSON    string `json:"tabsJson"`
	ActiveTabID string `json:"activeTabId"`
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

	if err := runMigrations(path); err != nil {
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

func runMigrations(dbPath string) error {
	db, err := sql.Open("sqlite", dbPath+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)")
	if err != nil {
		return fmt.Errorf("open sqlite for migrations: %w", err)
	}
	db.SetMaxOpenConns(1)

	srcDriver, err := iofs.New(migrationsFS, "migrations")
	if err != nil {
		_ = db.Close()
		return fmt.Errorf("create migration iofs driver: %w", err)
	}

	dbDriver, err := sqlite3.WithInstance(db, &sqlite3.Config{})
	if err != nil {
		_ = db.Close()
		return fmt.Errorf("create sqlite migration driver: %w", err)
	}

	m, err := migrate.NewWithInstance("iofs", srcDriver, "sqlite3", dbDriver)
	if err != nil {
		_ = db.Close()
		return fmt.Errorf("initialize migrate instance: %w", err)
	}
	defer func() {
		_, _ = m.Close()
		_ = db.Close()
	}()

	// Seamlessly adopt databases previously migrated via the legacy _koda_migrations table.
	var hasLegacy, hasSchemaMigrations int
	_ = db.QueryRow(`SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name='_koda_migrations'`).Scan(&hasLegacy)
	_ = db.QueryRow(`SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name='schema_migrations'`).Scan(&hasSchemaMigrations)
	if hasLegacy > 0 && hasSchemaMigrations == 0 {
		var maxVer int
		if err := db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM _koda_migrations`).Scan(&maxVer); err == nil && maxVer > 0 {
			if err := m.Force(maxVer); err != nil {
				return fmt.Errorf("seed schema_migrations from legacy version %d: %w", maxVer, err)
			}
		}
	}

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("run sqlite migrations: %w", err)
	}
	return nil
}

// ---- workspaces ----

func (s *Service) ListWorkspaces() ([]Workspace, error) {
	rows, err := s.db.Query(`SELECT id, name, dek_encrypted, is_synced, role, revision, updated_at FROM workspaces ORDER BY created_at, name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Workspace, 0)
	for rows.Next() {
		var w Workspace
		var isSynced int
		if err := rows.Scan(&w.ID, &w.Name, &w.DEKEncrypted, &isSynced, &w.Role, &w.Revision, &w.UpdatedAt); err != nil {
			return nil, err
		}
		w.IsSynced = isSynced != 0
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *Service) GetWorkspaceByID(id string) (*Workspace, error) {
	var w Workspace
	var isSynced int
	err := s.db.QueryRow(
		`SELECT id, name, dek_encrypted, is_synced, role, revision, updated_at FROM workspaces WHERE id = ?`,
		id,
	).Scan(&w.ID, &w.Name, &w.DEKEncrypted, &isSynced, &w.Role, &w.Revision, &w.UpdatedAt)
	if err != nil {
		return nil, err
	}
	w.IsSynced = isSynced != 0
	return &w, nil
}

func (s *Service) InsertWorkspace(w Workspace) error {
	isSynced := 0
	if w.IsSynced {
		isSynced = 1
	}
	role := w.Role
	if role == "" {
		role = "owner"
	}
	_, err := s.db.Exec(
		`INSERT INTO workspaces (id, name, dek_encrypted, is_synced, role, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		w.ID, w.Name, w.DEKEncrypted, isSynced, role, w.Revision, w.UpdatedAt,
	)
	return err
}

func (s *Service) UpsertWorkspace(w Workspace) error {
	isSynced := 0
	if w.IsSynced {
		isSynced = 1
	}
	role := w.Role
	if role == "" {
		role = "owner"
	}
	_, err := s.db.Exec(
		`INSERT INTO workspaces (id, name, dek_encrypted, is_synced, role, revision, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   name = excluded.name,
		   dek_encrypted = CASE WHEN excluded.dek_encrypted != '' THEN excluded.dek_encrypted ELSE workspaces.dek_encrypted END,
		   is_synced = excluded.is_synced,
		   role = excluded.role,
		   revision = CASE WHEN excluded.revision > 0 THEN excluded.revision ELSE workspaces.revision END,
		   updated_at = excluded.updated_at`,
		w.ID, w.Name, w.DEKEncrypted, isSynced, role, w.Revision, w.UpdatedAt,
	)
	return err
}

func (s *Service) UpdateWorkspaceSyncState(id string, isSynced bool, revision int64, updatedAt, dekEncrypted string) error {
	syncFlag := 0
	if isSynced {
		syncFlag = 1
	}
	_, err := s.db.Exec(
		`UPDATE workspaces
		 SET is_synced = ?, revision = ?, updated_at = ?,
		     dek_encrypted = CASE WHEN ? != '' THEN ? ELSE dek_encrypted END
		 WHERE id = ?`,
		syncFlag, revision, updatedAt, dekEncrypted, dekEncrypted, id,
	)
	return err
}

func (s *Service) RenameWorkspace(id, name string) error {
	_, err := s.db.Exec(`UPDATE workspaces SET name = ? WHERE id = ?`, name, id)
	return err
}

func (s *Service) DeleteWorkspace(id string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	for _, q := range []string{
		`DELETE FROM hosts WHERE workspace_id = ?`,
		`DELETE FROM folders WHERE workspace_id = ?`,
		`DELETE FROM keychain_items WHERE workspace_id = ?`,
		`DELETE FROM open_tabs WHERE workspace_id = ?`,
		`DELETE FROM workspaces WHERE id = ?`,
	} {
		if _, err := tx.Exec(q, id); err != nil {
			return err
		}
	}
	return tx.Commit()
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

func (s *Service) UpdateFolder(f Folder) error {
	var parent any
	if f.ParentID != nil && *f.ParentID != "" {
		parent = *f.ParentID
	}
	_, err := s.db.Exec(
		`UPDATE folders SET parent_id = ?, name = ? WHERE id = ? AND workspace_id = ?`,
		parent, f.Name, f.ID, f.WorkspaceID,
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

func encryptKeychainItem(item *KeychainItem) error {
	dek, err := crypto.GetOrCreateLocalDEK(item.WorkspaceID)
	if err != nil {
		return fmt.Errorf("load workspace dek: %w", err)
	}
	if item.Password, err = crypto.EncryptWithDEK(dek, item.Password); err != nil {
		return err
	}
	if item.PrivateKey, err = crypto.EncryptWithDEK(dek, item.PrivateKey); err != nil {
		return err
	}
	if item.Passphrase, err = crypto.EncryptWithDEK(dek, item.Passphrase); err != nil {
		return err
	}
	return nil
}

func decryptKeychainItem(item *KeychainItem) {
	dek, err := crypto.GetLocalDEK(item.WorkspaceID)
	if err != nil {
		return
	}
	if p, err := crypto.DecryptWithDEK(dek, item.Password); err == nil {
		item.Password = p
	}
	if pk, err := crypto.DecryptWithDEK(dek, item.PrivateKey); err == nil {
		item.PrivateKey = pk
	}
	if pp, err := crypto.DecryptWithDEK(dek, item.Passphrase); err == nil {
		item.Passphrase = pp
	}
}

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
		decryptKeychainItem(&item)
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Service) InsertKeychainItem(item KeychainItem) error {
	if err := encryptKeychainItem(&item); err != nil {
		return err
	}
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
	if item.WorkspaceID == "" {
		if existing, err := s.GetKeychainItemByID(item.ID); err == nil && existing != nil {
			item.WorkspaceID = existing.WorkspaceID
		}
	}
	if err := encryptKeychainItem(&item); err != nil {
		return err
	}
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
	decryptKeychainItem(&item)
	return &item, nil
}

// ReplaceWorkspaceSnapshot atomically replaces folders, hosts, and keychain items for a synced workspace.
// Keychain secrets are re-encrypted at rest with the local workspace DEK.
func (s *Service) ReplaceWorkspaceSnapshot(workspaceID string, folders []Folder, hosts []Host, keychain []KeychainItem) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`DELETE FROM hosts WHERE workspace_id = ?`, workspaceID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM folders WHERE workspace_id = ?`, workspaceID); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM keychain_items WHERE workspace_id = ?`, workspaceID); err != nil {
		return err
	}

	for _, f := range folders {
		var parent any
		if f.ParentID != nil && *f.ParentID != "" {
			parent = *f.ParentID
		}
		if _, err := tx.Exec(
			`INSERT INTO folders (id, workspace_id, parent_id, name) VALUES (?, ?, ?, ?)`,
			f.ID, workspaceID, parent, f.Name,
		); err != nil {
			return err
		}
	}

	for _, item := range keychain {
		item.WorkspaceID = workspaceID
		if err := encryptKeychainItem(&item); err != nil {
			return err
		}
		var linked any
		if item.LinkedKeyID != nil && *item.LinkedKeyID != "" {
			linked = *item.LinkedKeyID
		}
		if _, err := tx.Exec(
			`INSERT INTO keychain_items (id, workspace_id, kind, name, username, password, private_key, public_key, key_type, passphrase, linked_key_id)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			item.ID, workspaceID, item.Kind, item.Name,
			item.Username, item.Password, item.PrivateKey,
			item.PublicKey, item.KeyType, item.Passphrase, linked,
		); err != nil {
			return err
		}
	}

	for _, h := range hosts {
		var folder, identity, keychainID any
		if h.FolderID != nil && *h.FolderID != "" {
			folder = *h.FolderID
		}
		if h.Identity != "" {
			identity = h.Identity
		}
		if h.KeychainID != nil && *h.KeychainID != "" {
			keychainID = *h.KeychainID
		}
		if _, err := tx.Exec(
			`INSERT INTO hosts (id, workspace_id, folder_id, name, host, user, port, identity, keychain_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			h.ID, workspaceID, folder, h.Name, h.Host, h.User, h.Port, identity, keychainID,
		); err != nil {
			return err
		}
	}

	return tx.Commit()
}

// GetOpenTabs returns the persisted open terminal tabs for a workspace.
func (s *Service) GetOpenTabs(workspaceID string) (*TabState, error) {
	st := &TabState{
		WorkspaceID: workspaceID,
		TabsJSON:    "[]",
		ActiveTabID: "",
	}
	err := s.db.QueryRow(
		`SELECT tabs_json, active_tab_id FROM open_tabs WHERE workspace_id = ?`,
		workspaceID,
	).Scan(&st.TabsJSON, &st.ActiveTabID)
	if err == sql.ErrNoRows {
		return st, nil
	}
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(st.TabsJSON) == "" {
		st.TabsJSON = "[]"
	}
	return st, nil
}

// SaveOpenTabs persists the open terminal tabs and active tab ID for a workspace.
func (s *Service) SaveOpenTabs(workspaceID, tabsJSON, activeTabID string) error {
	if strings.TrimSpace(tabsJSON) == "" {
		tabsJSON = "[]"
	}
	_, err := s.db.Exec(
		`INSERT INTO open_tabs (workspace_id, tabs_json, active_tab_id, updated_at)
		 VALUES (?, ?, ?, datetime('now'))
		 ON CONFLICT(workspace_id) DO UPDATE SET
		   tabs_json = excluded.tabs_json,
		   active_tab_id = excluded.active_tab_id,
		   updated_at = datetime('now')`,
		workspaceID, tabsJSON, activeTabID,
	)
	return err
}
