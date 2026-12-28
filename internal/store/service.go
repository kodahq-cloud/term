package store

import (
	"bufio"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/kodahq-cloud/term/internal/crypto"
	"github.com/kodahq-cloud/term/migration"
	"golang.org/x/crypto/ssh"
	_ "modernc.org/sqlite"
)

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
	AuthType    string  `json:"authType,omitempty"`
	Identity    string  `json:"identity,omitempty"`
	KeychainID  *string `json:"keychainId,omitempty"`
	Password    string  `json:"password,omitempty"`
	PrivateKey  string  `json:"privateKey,omitempty"`
	Passphrase  string  `json:"passphrase,omitempty"`
}

type Snippet struct {
	ID        int64  `json:"id"`
	Label     string `json:"label"`
	Cmd       string `json:"cmd"`
	CreatedAt string `json:"createdAt,omitempty"`
}

type KnownHost struct {
	ID          string `json:"id"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	KeyType     string `json:"keyType"`
	Fingerprint string `json:"fingerprint"`
	PublicKey   string `json:"publicKey"`
	Source      string `json:"source"`
	CreatedAt   string `json:"createdAt,omitempty"`
	UpdatedAt   string `json:"updatedAt,omitempty"`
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

type PortForward struct {
	ID          string `json:"id"`
	WorkspaceID string `json:"workspaceId"`
	Name        string `json:"name"`
	Kind        string `json:"kind"` // "local" | "remote" | "dynamic"
	HostID      string `json:"hostId"`
	BindAddress string `json:"bindAddress"`
	LocalPort   int    `json:"localPort"`
	RemoteHost  string `json:"remoteHost"`
	RemotePort  int    `json:"remotePort"`
	CreatedAt   string `json:"createdAt,omitempty"`
	UpdatedAt   string `json:"updatedAt,omitempty"`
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

func sanitizeUserKey(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String()
}

// UsersDir returns ~/.koda-term/users (consistent with koda-api and koda-db).
func UsersDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	usersDir := filepath.Join(home, ".koda-term", "users")
	if err := os.MkdirAll(usersDir, 0o755); err != nil {
		return "", err
	}
	return usersDir, nil
}

// UserDBPath returns ~/.koda-term/users/<user>/app.db.
// Returns an error when userKey is empty because login is required.
func UserDBPath(userKey string) (string, error) {
	key := sanitizeUserKey(userKey)
	if key == "" {
		return "", errors.New("user key is required (login required)")
	}
	usersDir, err := UsersDir()
	if err != nil {
		return "", err
	}
	userDir := filepath.Join(usersDir, key)
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(userDir, "app.db"), nil
}

// DBPath returns ~/.koda-term/users/default/app.db (consistent with koda-api and koda-db).
func DBPath() (string, error) {
	return UserDBPath("default")
}

func NewService() (*Service, error) {
	path, err := DBPath()
	if err != nil {
		return nil, fmt.Errorf("resolve db path: %w", err)
	}
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)&_pragma=cache_size(-8000)&_pragma=temp_store(MEMORY)")
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1)

	if err := migration.MigrateUp(path); err != nil {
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
		`DELETE FROM port_forwards WHERE workspace_id = ?`,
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

func encryptHost(h *Host) error {
	if h.Password == "" && h.PrivateKey == "" && h.Passphrase == "" {
		return nil
	}
	dek, err := crypto.GetOrCreateLocalDEK(h.WorkspaceID)
	if err != nil {
		return fmt.Errorf("load workspace dek: %w", err)
	}
	if h.Password, err = crypto.EncryptWithDEK(dek, h.Password); err != nil {
		return err
	}
	if h.PrivateKey, err = crypto.EncryptWithDEK(dek, h.PrivateKey); err != nil {
		return err
	}
	if h.Passphrase, err = crypto.EncryptWithDEK(dek, h.Passphrase); err != nil {
		return err
	}
	return nil
}

func decryptHost(h *Host) {
	if h.Password == "" && h.PrivateKey == "" && h.Passphrase == "" {
		return
	}
	dek, err := crypto.GetLocalDEK(h.WorkspaceID)
	if err != nil {
		return
	}
	if p, err := crypto.DecryptWithDEK(dek, h.Password); err == nil {
		h.Password = p
	}
	if pk, err := crypto.DecryptWithDEK(dek, h.PrivateKey); err == nil {
		h.PrivateKey = pk
	}
	if pp, err := crypto.DecryptWithDEK(dek, h.Passphrase); err == nil {
		h.Passphrase = pp
	}
}

func normalizeHostAuthType(h *Host) {
	switch strings.ToLower(strings.TrimSpace(h.AuthType)) {
	case "keychain", "password", "private_key", "identity_file":
		h.AuthType = strings.ToLower(strings.TrimSpace(h.AuthType))
	default:
		if h.KeychainID != nil && *h.KeychainID != "" {
			h.AuthType = "keychain"
		} else if h.Password != "" {
			h.AuthType = "password"
		} else if h.PrivateKey != "" {
			h.AuthType = "private_key"
		} else if h.Identity != "" {
			h.AuthType = "identity_file"
		} else {
			h.AuthType = "keychain"
		}
	}
}

func (s *Service) ListHosts(workspaceID string) ([]Host, error) {
	rows, err := s.db.Query(
		`SELECT id, workspace_id, folder_id, name, host, user, port, auth_type, identity, keychain_id, password, private_key, passphrase FROM hosts WHERE workspace_id = ? ORDER BY name COLLATE NOCASE`,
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
		var authType sql.NullString
		var identity sql.NullString
		var keychainID sql.NullString
		var password sql.NullString
		var privateKey sql.NullString
		var passphrase sql.NullString
		if err := rows.Scan(&h.ID, &h.WorkspaceID, &folder, &h.Name, &h.Host, &h.User, &h.Port, &authType, &identity, &keychainID, &password, &privateKey, &passphrase); err != nil {
			return nil, err
		}
		if folder.Valid {
			f := folder.String
			h.FolderID = &f
		}
		if authType.Valid {
			h.AuthType = authType.String
		}
		if identity.Valid {
			h.Identity = identity.String
		}
		if keychainID.Valid && keychainID.String != "" {
			k := keychainID.String
			h.KeychainID = &k
		}
		h.Password = password.String
		h.PrivateKey = privateKey.String
		h.Passphrase = passphrase.String
		decryptHost(&h)
		normalizeHostAuthType(&h)
		out = append(out, h)
	}
	return out, rows.Err()
}

func (s *Service) InsertHost(h Host) error {
	normalizeHostAuthType(&h)
	if err := encryptHost(&h); err != nil {
		return err
	}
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
		`INSERT INTO hosts (id, workspace_id, folder_id, name, host, user, port, auth_type, identity, keychain_id, password, private_key, passphrase) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		h.ID, h.WorkspaceID, folder, h.Name, h.Host, h.User, h.Port, h.AuthType, identity, keychainID, h.Password, h.PrivateKey, h.Passphrase,
	)
	return err
}

func (s *Service) UpdateHost(h Host) error {
	if h.WorkspaceID == "" {
		if existing, err := s.GetHostByID(h.ID); err == nil && existing != nil {
			h.WorkspaceID = existing.WorkspaceID
		}
	}
	normalizeHostAuthType(&h)
	if err := encryptHost(&h); err != nil {
		return err
	}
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
		`UPDATE hosts SET folder_id = ?, name = ?, host = ?, user = ?, port = ?, auth_type = ?, identity = ?, keychain_id = ?, password = ?, private_key = ?, passphrase = ? WHERE id = ?`,
		folder, h.Name, h.Host, h.User, h.Port, h.AuthType, identity, keychainID, h.Password, h.PrivateKey, h.Passphrase, h.ID,
	)
	return err
}

func (s *Service) DeleteHost(id string) error {
	_, _ = s.db.Exec(`DELETE FROM port_forwards WHERE host_id = ?`, id)
	_, err := s.db.Exec(`DELETE FROM hosts WHERE id = ?`, id)
	return err
}

// ---- snippets ----

func (s *Service) ListSnippets() ([]Snippet, error) {
	rows, err := s.db.Query(`SELECT id, label, cmd, created_at FROM snippets ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Snippet, 0)
	for rows.Next() {
		var sn Snippet
		if err := rows.Scan(&sn.ID, &sn.Label, &sn.Cmd, &sn.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, sn)
	}
	return out, rows.Err()
}

func (s *Service) InsertSnippet(sn Snippet) (*Snippet, error) {
	label := strings.TrimSpace(sn.Label)
	cmd := strings.TrimSpace(sn.Cmd)
	if label == "" {
		return nil, fmt.Errorf("snippet label is required")
	}
	if cmd == "" {
		return nil, fmt.Errorf("snippet command is required")
	}
	res, err := s.db.Exec(`INSERT INTO snippets (label, cmd) VALUES (?, ?)`, label, cmd)
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	return &Snippet{
		ID:    id,
		Label: label,
		Cmd:   cmd,
	}, nil
}

func (s *Service) UpdateSnippet(sn Snippet) error {
	label := strings.TrimSpace(sn.Label)
	cmd := strings.TrimSpace(sn.Cmd)
	if sn.ID <= 0 {
		return fmt.Errorf("snippet id is required")
	}
	if label == "" {
		return fmt.Errorf("snippet label is required")
	}
	if cmd == "" {
		return fmt.Errorf("snippet command is required")
	}
	_, err := s.db.Exec(`UPDATE snippets SET label = ?, cmd = ? WHERE id = ?`, label, cmd, sn.ID)
	return err
}

func (s *Service) DeleteSnippet(id int64) error {
	_, err := s.db.Exec(`DELETE FROM snippets WHERE id = ?`, id)
	return err
}

// ---- known hosts ----

func generateID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func parsePublicKeyMeta(pubKeyText string) (keyType, fingerprint, normalized string) {
	trimmed := strings.TrimSpace(pubKeyText)
	if trimmed == "" {
		return "", "", ""
	}
	if pk, _, _, _, err := ssh.ParseAuthorizedKey([]byte(trimmed)); err == nil {
		return pk.Type(), ssh.FingerprintSHA256(pk), strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pk)))
	}
	// If user pasted a full known_hosts line (`host keytype base64 ...`), try stripping the host field.
	fields := strings.Fields(trimmed)
	if len(fields) >= 3 {
		rest := strings.Join(fields[1:], " ")
		if pk, _, _, _, err := ssh.ParseAuthorizedKey([]byte(rest)); err == nil {
			return pk.Type(), ssh.FingerprintSHA256(pk), strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pk)))
		}
		return fields[1], "", rest
	}
	if len(fields) >= 2 {
		return fields[0], "", trimmed
	}
	return "", "", trimmed
}

func parseKnownHostToken(token string) (host string, port int) {
	token = strings.TrimSpace(token)
	port = 22
	if strings.HasPrefix(token, "[") {
		if idx := strings.Index(token, "]:"); idx > 1 {
			host = token[1:idx]
			if p, err := strconv.Atoi(token[idx+2:]); err == nil && p > 0 && p <= 65535 {
				port = p
			}
			return host, port
		}
	}
	return token, port
}

func (s *Service) ListKnownHosts() ([]KnownHost, error) {
	rows, err := s.db.Query(
		`SELECT id, host, port, key_type, fingerprint, public_key, source, created_at, updated_at
		 FROM known_hosts
		 ORDER BY host COLLATE NOCASE, port, key_type`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]KnownHost, 0)
	for rows.Next() {
		var kh KnownHost
		if err := rows.Scan(
			&kh.ID, &kh.Host, &kh.Port, &kh.KeyType, &kh.Fingerprint,
			&kh.PublicKey, &kh.Source, &kh.CreatedAt, &kh.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, kh)
	}
	return out, rows.Err()
}

func (s *Service) InsertKnownHost(kh KnownHost) error {
	kh.Host = strings.TrimSpace(kh.Host)
	if kh.Host == "" {
		return fmt.Errorf("host is required")
	}
	if kh.Port <= 0 || kh.Port > 65535 {
		kh.Port = 22
	}
	if strings.TrimSpace(kh.PublicKey) == "" {
		return fmt.Errorf("public key is required")
	}
	kt, fp, norm := parsePublicKeyMeta(kh.PublicKey)
	if kh.KeyType == "" {
		kh.KeyType = kt
	}
	if kh.Fingerprint == "" {
		kh.Fingerprint = fp
	}
	if norm != "" {
		kh.PublicKey = norm
	}
	if kh.ID == "" {
		kh.ID = generateID()
	}
	if kh.Source == "" {
		kh.Source = "app"
	}
	_, err := s.db.Exec(
		`INSERT INTO known_hosts (id, host, port, key_type, fingerprint, public_key, source)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		kh.ID, kh.Host, kh.Port, kh.KeyType, kh.Fingerprint, kh.PublicKey, kh.Source,
	)
	return err
}

func (s *Service) UpdateKnownHost(kh KnownHost) error {
	kh.Host = strings.TrimSpace(kh.Host)
	if kh.ID == "" {
		return fmt.Errorf("known host id is required")
	}
	if kh.Host == "" {
		return fmt.Errorf("host is required")
	}
	if kh.Port <= 0 || kh.Port > 65535 {
		kh.Port = 22
	}
	if strings.TrimSpace(kh.PublicKey) == "" {
		return fmt.Errorf("public key is required")
	}
	kt, fp, norm := parsePublicKeyMeta(kh.PublicKey)
	if kt != "" {
		kh.KeyType = kt
	}
	if fp != "" {
		kh.Fingerprint = fp
	}
	if norm != "" {
		kh.PublicKey = norm
	}
	_, err := s.db.Exec(
		`UPDATE known_hosts
		 SET host = ?, port = ?, key_type = ?, fingerprint = ?, public_key = ?, updated_at = datetime('now')
		 WHERE id = ?`,
		kh.Host, kh.Port, kh.KeyType, kh.Fingerprint, kh.PublicKey, kh.ID,
	)
	return err
}

func (s *Service) DeleteKnownHost(id string) error {
	_, err := s.db.Exec(`DELETE FROM known_hosts WHERE id = ?`, id)
	return err
}

func (s *Service) ClearKnownHosts() error {
	_, err := s.db.Exec(`DELETE FROM known_hosts`)
	return err
}

func isHashedHost(h string) bool {
	return strings.HasPrefix(h, "|1|")
}

func matchHashedHost(hashed string, candidates []string) (matched string, port int, ok bool) {
	parts := strings.Split(hashed, "|")
	if len(parts) != 4 || parts[0] != "" || parts[1] != "1" {
		return "", 22, false
	}
	salt, err := base64.StdEncoding.DecodeString(parts[2])
	if err != nil {
		return "", 22, false
	}
	want, err := base64.StdEncoding.DecodeString(parts[3])
	if err != nil {
		return "", 22, false
	}
	for _, cand := range candidates {
		mac := hmac.New(sha1.New, salt)
		mac.Write([]byte(cand))
		if hmac.Equal(mac.Sum(nil), want) {
			h, p := parseKnownHostToken(cand)
			return h, p, true
		}
	}
	return "", 22, false
}

func (s *Service) knownHostCandidates() []string {
	seen := make(map[string]struct{})
	out := make([]string, 0)
	add := func(v string) {
		v = strings.TrimSpace(v)
		if v == "" {
			return
		}
		if _, ok := seen[v]; ok {
			return
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	rows, err := s.db.Query(`SELECT host, port FROM hosts`)
	if err == nil {
		for rows.Next() {
			var h string
			var p int
			if scanErr := rows.Scan(&h, &p); scanErr == nil {
				add(h)
				if p > 0 && p != 22 {
					add(fmt.Sprintf("[%s]:%d", h, p))
				}
			}
		}
		_ = rows.Close()
	}
	return out
}

// ImportSystemKnownHosts reads ~/.ssh/known_hosts and inserts any new host key entries into SQLite.
// Hashed entries (|1|salt|hash from OpenSSH HashKnownHosts) are matched against saved hosts when possible.
func (s *Service) ImportSystemKnownHosts() (int, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return 0, fmt.Errorf("resolve home directory: %w", err)
	}
	path := filepath.Join(home, ".ssh", "known_hosts")
	f, err := os.Open(path)
	if err != nil {
		return 0, fmt.Errorf("open %s: %w", path, err)
	}
	defer f.Close()

	candidates := s.knownHostCandidates()

	tx, txErr := s.db.Begin()
	if txErr != nil {
		return 0, fmt.Errorf("begin known_hosts tx: %w", txErr)
	}
	defer func() { _ = tx.Rollback() }()

	// Upgrade any previously imported hashed entries if they now match a saved host.
	if len(candidates) > 0 {
		if hRows, qErr := tx.Query(`SELECT id, host FROM known_hosts WHERE host LIKE '|1|%'`); qErr == nil {
			type patch struct {
				id   string
				host string
				port int
			}
			var patches []patch
			for hRows.Next() {
				var id, h string
				if scanErr := hRows.Scan(&id, &h); scanErr == nil {
					if mh, mp, ok := matchHashedHost(h, candidates); ok {
						patches = append(patches, patch{id: id, host: mh, port: mp})
					}
				}
			}
			_ = hRows.Close()
			for _, p := range patches {
				_, _ = tx.Exec(
					`UPDATE known_hosts SET host = ?, port = ?, updated_at = datetime('now') WHERE id = ?`,
					p.host, p.port, p.id,
				)
			}
		}
	}

	existing := make(map[string]struct{})
	rows, err := tx.Query(`SELECT host, port, public_key FROM known_hosts`)
	if err == nil {
		for rows.Next() {
			var h, pk string
			var p int
			if scanErr := rows.Scan(&h, &p, &pk); scanErr == nil {
				existing[fmt.Sprintf("%s:%d:%s", h, p, strings.TrimSpace(pk))] = struct{}{}
			}
		}
		_ = rows.Close()
	}

	insertStmt, stmtErr := tx.Prepare(
		`INSERT INTO known_hosts (id, host, port, key_type, fingerprint, public_key, source)
		 VALUES (?, ?, ?, ?, ?, ?, 'system')`,
	)
	if stmtErr != nil {
		return 0, fmt.Errorf("prepare known_hosts insert: %w", stmtErr)
	}
	defer func() { _ = insertStmt.Close() }()

	imported := 0
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "@") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 3 {
			continue
		}
		rawHosts := fields[0]
		pubKeyRaw := strings.Join(fields[1:3], " ")
		kt, fp, norm := parsePublicKeyMeta(pubKeyRaw)
		if norm == "" {
			continue
		}

		for _, token := range strings.Split(rawHosts, ",") {
			host, port := parseKnownHostToken(token)
			if host == "" {
				continue
			}
			if isHashedHost(host) && len(candidates) > 0 {
				if mh, mp, ok := matchHashedHost(host, candidates); ok {
					host = mh
					port = mp
				}
			}
			dedupKey := fmt.Sprintf("%s:%d:%s", host, port, norm)
			if _, ok := existing[dedupKey]; ok {
				continue
			}
			if _, insErr := insertStmt.Exec(generateID(), host, port, kt, fp, norm); insErr != nil {
				continue
			}
			existing[dedupKey] = struct{}{}
			imported++
		}
	}
	if err := scanner.Err(); err != nil {
		return imported, fmt.Errorf("read %s: %w", path, err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit known_hosts tx: %w", err)
	}
	return imported, nil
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
	var folder, authType, identity, keychainID, password, privateKey, passphrase sql.NullString
	err := s.db.QueryRow(
		`SELECT id, workspace_id, folder_id, name, host, user, port, auth_type, identity, keychain_id, password, private_key, passphrase FROM hosts WHERE id = ?`,
		id,
	).Scan(&h.ID, &h.WorkspaceID, &folder, &h.Name, &h.Host, &h.User, &h.Port, &authType, &identity, &keychainID, &password, &privateKey, &passphrase)
	if err != nil {
		return nil, err
	}
	if folder.Valid {
		v := folder.String
		h.FolderID = &v
	}
	if authType.Valid {
		h.AuthType = authType.String
	}
	if identity.Valid {
		h.Identity = identity.String
	}
	if keychainID.Valid && keychainID.String != "" {
		v := keychainID.String
		h.KeychainID = &v
	}
	h.Password = password.String
	h.PrivateKey = privateKey.String
	h.Passphrase = passphrase.String
	decryptHost(&h)
	normalizeHostAuthType(&h)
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
		h.WorkspaceID = workspaceID
		normalizeHostAuthType(&h)
		if err := encryptHost(&h); err != nil {
			return err
		}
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
			`INSERT INTO hosts (id, workspace_id, folder_id, name, host, user, port, auth_type, identity, keychain_id, password, private_key, passphrase) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			h.ID, workspaceID, folder, h.Name, h.Host, h.User, h.Port, h.AuthType, identity, keychainID, h.Password, h.PrivateKey, h.Passphrase,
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

// ---- port forwarding ----

func normalizePortForward(pf *PortForward) {
	switch strings.ToLower(strings.TrimSpace(pf.Kind)) {
	case "remote":
		pf.Kind = "remote"
	case "dynamic":
		pf.Kind = "dynamic"
	default:
		pf.Kind = "local"
	}
	if strings.TrimSpace(pf.BindAddress) == "" {
		pf.BindAddress = "127.0.0.1"
	} else {
		pf.BindAddress = strings.TrimSpace(pf.BindAddress)
	}
	if strings.TrimSpace(pf.RemoteHost) == "" {
		pf.RemoteHost = "127.0.0.1"
	} else {
		pf.RemoteHost = strings.TrimSpace(pf.RemoteHost)
	}
}

func (s *Service) ListPortForwards(workspaceID string) ([]PortForward, error) {
	rows, err := s.db.Query(
		`SELECT id, workspace_id, name, kind, host_id, bind_address, local_port, remote_host, remote_port, created_at, updated_at
		 FROM port_forwards
		 WHERE workspace_id = ?
		 ORDER BY name COLLATE NOCASE`,
		workspaceID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]PortForward, 0)
	for rows.Next() {
		var pf PortForward
		if err := rows.Scan(
			&pf.ID, &pf.WorkspaceID, &pf.Name, &pf.Kind, &pf.HostID,
			&pf.BindAddress, &pf.LocalPort, &pf.RemoteHost, &pf.RemotePort,
			&pf.CreatedAt, &pf.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, pf)
	}
	return out, rows.Err()
}

func (s *Service) GetPortForwardByID(id string) (*PortForward, error) {
	var pf PortForward
	err := s.db.QueryRow(
		`SELECT id, workspace_id, name, kind, host_id, bind_address, local_port, remote_host, remote_port, created_at, updated_at
		 FROM port_forwards
		 WHERE id = ?`,
		id,
	).Scan(
		&pf.ID, &pf.WorkspaceID, &pf.Name, &pf.Kind, &pf.HostID,
		&pf.BindAddress, &pf.LocalPort, &pf.RemoteHost, &pf.RemotePort,
		&pf.CreatedAt, &pf.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &pf, nil
}

func (s *Service) InsertPortForward(pf PortForward) error {
	normalizePortForward(&pf)
	_, err := s.db.Exec(
		`INSERT INTO port_forwards (id, workspace_id, name, kind, host_id, bind_address, local_port, remote_host, remote_port)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		pf.ID, pf.WorkspaceID, pf.Name, pf.Kind, pf.HostID,
		pf.BindAddress, pf.LocalPort, pf.RemoteHost, pf.RemotePort,
	)
	return err
}

func (s *Service) UpdatePortForward(pf PortForward) error {
	normalizePortForward(&pf)
	_, err := s.db.Exec(
		`UPDATE port_forwards
		 SET name = ?, kind = ?, host_id = ?, bind_address = ?, local_port = ?, remote_host = ?, remote_port = ?, updated_at = datetime('now')
		 WHERE id = ?`,
		pf.Name, pf.Kind, pf.HostID, pf.BindAddress, pf.LocalPort, pf.RemoteHost, pf.RemotePort, pf.ID,
	)
	return err
}

func (s *Service) DeletePortForward(id string) error {
	_, err := s.db.Exec(`DELETE FROM port_forwards WHERE id = ?`, id)
	return err
}

// WriteExportFile writes exported JSON content to the user-selected file path with owner-only permissions.
func (s *Service) WriteExportFile(targetPath, content string) error {
	p := strings.TrimSpace(targetPath)
	if p == "" {
		return fmt.Errorf("file path is required")
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	return os.WriteFile(p, []byte(content), 0o600)
}

// ReadImportFile reads a user-selected JSON export file from disk.
func (s *Service) ReadImportFile(sourcePath string) (string, error) {
	p := strings.TrimSpace(sourcePath)
	if p == "" {
		return "", fmt.Errorf("file path is required")
	}
	data, err := os.ReadFile(p)
	if err != nil {
		return "", err
	}
	return string(data), nil
}
