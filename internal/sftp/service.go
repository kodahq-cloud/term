package sftp

import (
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/kodahq-cloud/term/internal/store"
	pkgsftp "github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

type FileEntry struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	IsDir   bool   `json:"isDir"`
	Size    int64  `json:"size"`
	ModTime string `json:"modTime"`
	Kind    string `json:"kind"`
}

type ListResult struct {
	Path    string      `json:"path"`
	Sep     string      `json:"sep"`
	Entries []FileEntry `json:"entries"`
}

type ConnectResult struct {
	SessionID string `json:"sessionId"`
	HomeDir   string `json:"homeDir"`
	HostName  string `json:"hostName"`
}

type remoteSession struct {
	sshClient  *ssh.Client
	sftpClient *pkgsftp.Client
	sshCmd     *exec.Cmd
	tempKey    string
	hostID     string
}

type Service struct {
	store    *store.Service
	mu       sync.Mutex
	sessions map[string]*remoteSession
	seq      int64
}

func NewService(storeSvc *store.Service) *Service {
	return &Service{
		store:    storeSvc,
		sessions: make(map[string]*remoteSession),
	}
}

func (sess *remoteSession) close() {
	if sess.sftpClient != nil {
		_ = sess.sftpClient.Close()
	}
	if sess.sshClient != nil {
		_ = sess.sshClient.Close()
	}
	if sess.sshCmd != nil && sess.sshCmd.Process != nil {
		_ = sess.sshCmd.Process.Kill()
		_ = sess.sshCmd.Wait()
	}
	if sess.tempKey != "" {
		_ = os.Remove(sess.tempKey)
	}
}

func (s *Service) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, sess := range s.sessions {
		sess.close()
		delete(s.sessions, id)
	}
}

func (s *Service) LocalHomeDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return home, nil
}

func (s *Service) ListLocal(dir string) (*ListResult, error) {
	target := strings.TrimSpace(dir)
	if target == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		target = home
	}
	clean := filepath.Clean(target)
	items, err := os.ReadDir(clean)
	if err != nil {
		return nil, err
	}

	entries := make([]FileEntry, 0, len(items))
	for _, item := range items {
		info, err := item.Info()
		if err != nil {
			continue
		}
		isDir := info.IsDir()
		kind := fileKind(item.Name(), isDir)
		size := info.Size()
		if isDir {
			size = 0
		}
		entries = append(entries, FileEntry{
			Name:    item.Name(),
			Path:    filepath.Join(clean, item.Name()),
			IsDir:   isDir,
			Size:    size,
			ModTime: info.ModTime().Format("2006-01-02 15:04"),
			Kind:    kind,
		})
	}
	sortEntries(entries)
	return &ListResult{
		Path:    clean,
		Sep:     string(os.PathSeparator),
		Entries: entries,
	}, nil
}

func (s *Service) MkdirLocal(dir string) error {
	return os.MkdirAll(strings.TrimSpace(dir), 0o755)
}

func (s *Service) DeleteLocal(target string) error {
	return os.RemoveAll(strings.TrimSpace(target))
}

func (s *Service) RenameLocal(oldPath, newPath string) error {
	return os.Rename(strings.TrimSpace(oldPath), strings.TrimSpace(newPath))
}

func (s *Service) ConnectHost(hostID string) (*ConnectResult, error) {
	host, err := s.store.GetHostByID(hostID)
	if err != nil {
		return nil, fmt.Errorf("load host: %w", err)
	}

	rawHost := strings.TrimSpace(host.Host)
	user := strings.TrimSpace(host.User)
	if user == "" {
		user = "root"
	}
	port := host.Port

	var privateKeyPEM, passphrase, password string
	switch host.AuthType {
	case "password":
		password = host.Password
	case "private_key":
		privateKeyPEM = host.PrivateKey
		passphrase = host.Passphrase
	case "identity_file":
		// handled below via host.Identity
	default: // "keychain"
		if host.KeychainID != nil && *host.KeychainID != "" {
			kc, kcErr := s.store.GetKeychainItemByID(*host.KeychainID)
			if kcErr == nil {
				if kc.Username != "" {
					user = kc.Username
				}
				if kc.Kind == "private_key" && kc.PrivateKey != "" {
					privateKeyPEM = kc.PrivateKey
					passphrase = kc.Passphrase
				} else if kc.Kind == "credentials" {
					if kc.LinkedKeyID != nil && *kc.LinkedKeyID != "" {
						if keyItem, kErr := s.store.GetKeychainItemByID(*kc.LinkedKeyID); kErr == nil && keyItem.PrivateKey != "" {
							privateKeyPEM = keyItem.PrivateKey
							passphrase = keyItem.Passphrase
						}
					}
					password = kc.Password
				}
			}
		}
	}

	// Resolve effective HostName / Port / User from ~/.ssh/config via `ssh -G`
	resolvedHost, resolvedUser, resolvedPort := resolveSSHConfig(rawHost, user, port)

	var sess *remoteSession
	if password == "" {
		// Use system ssh -s sftp so ~/.ssh/config, ProxyJump, agent, and VPN routing match Terminal 100%.
		idFile := expandTilde(strings.TrimSpace(host.Identity))
		tempKey := ""
		if privateKeyPEM != "" && passphrase == "" {
			f, fErr := os.CreateTemp("", "koda-term-sftp-*")
			if fErr != nil {
				return nil, fmt.Errorf("create temp key: %w", fErr)
			}
			if _, wErr := f.WriteString(privateKeyPEM + "\n"); wErr != nil {
				_ = f.Close()
				_ = os.Remove(f.Name())
				return nil, fmt.Errorf("write temp key: %w", wErr)
			}
			_ = f.Close()
			_ = os.Chmod(f.Name(), 0o600)
			tempKey = f.Name()
			idFile = tempKey
		}

		// If the key has a passphrase, fall through to Go ssh.Dial below (ssh BatchMode can't prompt).
		if passphrase == "" {
			args := []string{
				"-T",
				"-o", "BatchMode=yes",
				"-o", "ConnectTimeout=15",
				"-o", "ServerAliveInterval=30",
				"-o", "StrictHostKeyChecking=accept-new",
			}
			if port > 0 && port != 22 {
				args = append(args, "-p", strconv.Itoa(port))
			} else if resolvedPort > 0 && resolvedPort != 22 {
				args = append(args, "-p", strconv.Itoa(resolvedPort))
			}
			if idFile != "" {
				args = append(args, "-i", idFile)
			}
			target := rawHost
			if user != "" {
				target = user + "@" + rawHost
			}
			args = append(args, target, "-s", "sftp")

			cmd := exec.Command("ssh", args...)
			stdout, err := cmd.StdoutPipe()
			if err != nil {
				if tempKey != "" {
					_ = os.Remove(tempKey)
				}
				return nil, fmt.Errorf("sftp stdout pipe: %w", err)
			}
			stdin, err := cmd.StdinPipe()
			if err != nil {
				if tempKey != "" {
					_ = os.Remove(tempKey)
				}
				return nil, fmt.Errorf("sftp stdin pipe: %w", err)
			}
			if err := cmd.Start(); err != nil {
				if tempKey != "" {
					_ = os.Remove(tempKey)
				}
				return nil, fmt.Errorf("start ssh sftp: %w", err)
			}

			sftpClient, err := pkgsftp.NewClientPipe(stdout, stdin)
			if err != nil {
				_ = cmd.Process.Kill()
				_ = cmd.Wait()
				if tempKey != "" {
					_ = os.Remove(tempKey)
				}
				return nil, fmt.Errorf("open sftp to %s: %w", target, err)
			}
			sess = &remoteSession{
				sftpClient: sftpClient,
				sshCmd:     cmd,
				tempKey:    tempKey,
				hostID:     hostID,
			}
		}
	}

	if sess == nil {
		// Password auth or passphrase-protected key via Go ssh.Dial using ssh -G resolved host/port.
		authMethods := make([]ssh.AuthMethod, 0, 2)
		if privateKeyPEM != "" {
			signer, pErr := parseSigner([]byte(privateKeyPEM), passphrase)
			if pErr != nil {
				return nil, fmt.Errorf("parse private key: %w", pErr)
			}
			authMethods = append(authMethods, ssh.PublicKeys(signer))
		}
		if password != "" {
			pw := password
			authMethods = append(authMethods, ssh.Password(pw))
			authMethods = append(authMethods, ssh.KeyboardInteractive(func(_, _ string, questions []string, _ []bool) ([]string, error) {
				answers := make([]string, len(questions))
				for i := range answers {
					answers[i] = pw
				}
				return answers, nil
			}))
		}
		if len(authMethods) == 0 && strings.TrimSpace(host.Identity) != "" {
			keyPath := expandTilde(strings.TrimSpace(host.Identity))
			if data, rErr := os.ReadFile(keyPath); rErr == nil {
				if signer, pErr := parseSigner(data, ""); pErr == nil {
					authMethods = append(authMethods, ssh.PublicKeys(signer))
				}
			}
		}
		if len(authMethods) == 0 {
			return nil, fmt.Errorf("no authentication method configured for host %q — link a Key or Identity in Keychain", host.Name)
		}

		dialPort := resolvedPort
		if dialPort <= 0 {
			dialPort = 22
		}
		cfg := &ssh.ClientConfig{
			User:            resolvedUser,
			Auth:            authMethods,
			HostKeyCallback: ssh.InsecureIgnoreHostKey(),
			Timeout:         15 * time.Second,
		}
		addr := net.JoinHostPort(resolvedHost, strconv.Itoa(dialPort))
		sshClient, err := ssh.Dial("tcp", addr, cfg)
		if err != nil {
			return nil, fmt.Errorf("ssh connect to %s: %w", addr, err)
		}
		sftpClient, err := pkgsftp.NewClient(sshClient)
		if err != nil {
			_ = sshClient.Close()
			return nil, fmt.Errorf("open sftp subsystem: %w", err)
		}
		sess = &remoteSession{
			sshClient:  sshClient,
			sftpClient: sftpClient,
			hostID:     hostID,
		}
	}

	homeDir, err := sess.sftpClient.Getwd()
	if err != nil || homeDir == "" {
		homeDir = "/"
	}

	s.mu.Lock()
	s.seq++
	sessionID := fmt.Sprintf("sftp-%d", s.seq)
	s.sessions[sessionID] = sess
	s.mu.Unlock()

	return &ConnectResult{
		SessionID: sessionID,
		HomeDir:   homeDir,
		HostName:  host.Name,
	}, nil
}

func resolveSSHConfig(rawHost, fallbackUser string, fallbackPort int) (string, string, int) {
	resolvedHost := rawHost
	resolvedUser := fallbackUser
	resolvedPort := fallbackPort
	if resolvedPort <= 0 {
		resolvedPort = 22
	}
	target := rawHost
	if fallbackUser != "" {
		target = fallbackUser + "@" + rawHost
	}
	out, err := exec.Command("ssh", "-G", target).Output()
	if err != nil {
		return resolvedHost, resolvedUser, resolvedPort
	}
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch strings.ToLower(fields[0]) {
		case "hostname":
			resolvedHost = fields[1]
		case "user":
			if fallbackUser == "" {
				resolvedUser = fields[1]
			}
		case "port":
			if fallbackPort <= 0 || fallbackPort == 22 {
				if p, pErr := strconv.Atoi(fields[1]); pErr == nil && p > 0 {
					resolvedPort = p
				}
			}
		}
	}
	return resolvedHost, resolvedUser, resolvedPort
}

func (s *Service) DisconnectHost(sessionID string) {
	s.mu.Lock()
	sess, ok := s.sessions[sessionID]
	if ok {
		delete(s.sessions, sessionID)
	}
	s.mu.Unlock()
	if ok {
		sess.close()
	}
}

func (s *Service) getRemote(sessionID string) (*pkgsftp.Client, error) {
	s.mu.Lock()
	sess, ok := s.sessions[sessionID]
	s.mu.Unlock()
	if !ok || sess.sftpClient == nil {
		return nil, fmt.Errorf("sftp session not connected")
	}
	return sess.sftpClient, nil
}

func (s *Service) ListRemote(sessionID, dir string) (*ListResult, error) {
	cli, err := s.getRemote(sessionID)
	if err != nil {
		return nil, err
	}
	target := strings.TrimSpace(dir)
	if target == "" {
		target, err = cli.Getwd()
		if err != nil || target == "" {
			target = "/"
		}
	}
	clean := path.Clean(target)
	items, err := cli.ReadDir(clean)
	if err != nil {
		return nil, err
	}

	entries := make([]FileEntry, 0, len(items))
	for _, info := range items {
		isDir := info.IsDir()
		size := info.Size()
		if isDir {
			size = 0
		}
		entries = append(entries, FileEntry{
			Name:    info.Name(),
			Path:    path.Join(clean, info.Name()),
			IsDir:   isDir,
			Size:    size,
			ModTime: info.ModTime().Format("2006-01-02 15:04"),
			Kind:    fileKind(info.Name(), isDir),
		})
	}
	sortEntries(entries)
	return &ListResult{
		Path:    clean,
		Sep:     "/",
		Entries: entries,
	}, nil
}

func (s *Service) MkdirRemote(sessionID, dir string) error {
	cli, err := s.getRemote(sessionID)
	if err != nil {
		return err
	}
	return cli.MkdirAll(path.Clean(strings.TrimSpace(dir)))
}

func (s *Service) DeleteRemote(sessionID, target string) error {
	cli, err := s.getRemote(sessionID)
	if err != nil {
		return err
	}
	clean := path.Clean(strings.TrimSpace(target))
	info, err := cli.Stat(clean)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return cli.Remove(clean)
	}
	return removeRemoteRecursive(cli, clean)
}

func removeRemoteRecursive(cli *pkgsftp.Client, dir string) error {
	items, err := cli.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, item := range items {
		child := path.Join(dir, item.Name())
		if item.IsDir() {
			if err := removeRemoteRecursive(cli, child); err != nil {
				return err
			}
		} else {
			if err := cli.Remove(child); err != nil {
				return err
			}
		}
	}
	return cli.RemoveDirectory(dir)
}

func (s *Service) RenameRemote(sessionID, oldPath, newPath string) error {
	cli, err := s.getRemote(sessionID)
	if err != nil {
		return err
	}
	return cli.Rename(path.Clean(strings.TrimSpace(oldPath)), path.Clean(strings.TrimSpace(newPath)))
}

// TransferFile copies a file (or directory) between local↔host or host↔host.
// srcKind / dstKind must be "local" or "remote".
func (s *Service) TransferFile(srcKind, srcSessionID, srcPath, dstKind, dstSessionID, dstDir string) error {
	if srcKind == "local" && dstKind == "remote" {
		dstCli, err := s.getRemote(dstSessionID)
		if err != nil {
			return err
		}
		return uploadLocalToRemote(srcPath, dstCli, dstDir)
	}
	if srcKind == "remote" && dstKind == "local" {
		srcCli, err := s.getRemote(srcSessionID)
		if err != nil {
			return err
		}
		return downloadRemoteToLocal(srcCli, srcPath, dstDir)
	}
	if srcKind == "remote" && dstKind == "remote" {
		srcCli, err := s.getRemote(srcSessionID)
		if err != nil {
			return err
		}
		dstCli, err := s.getRemote(dstSessionID)
		if err != nil {
			return err
		}
		return copyRemoteToRemote(srcCli, srcPath, dstCli, dstDir)
	}
	// local -> local
	return copyLocalToLocal(srcPath, dstDir)
}

func uploadLocalToRemote(srcPath string, dstCli *pkgsftp.Client, dstDir string) error {
	info, err := os.Stat(srcPath)
	if err != nil {
		return err
	}
	dstPath := path.Join(dstDir, filepath.Base(srcPath))
	if info.IsDir() {
		if err := dstCli.MkdirAll(dstPath); err != nil {
			return err
		}
		entries, err := os.ReadDir(srcPath)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if err := uploadLocalToRemote(filepath.Join(srcPath, e.Name()), dstCli, dstPath); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := dstCli.Create(dstPath)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

func downloadRemoteToLocal(srcCli *pkgsftp.Client, srcPath, dstDir string) error {
	info, err := srcCli.Stat(srcPath)
	if err != nil {
		return err
	}
	dstPath := filepath.Join(dstDir, path.Base(srcPath))
	if info.IsDir() {
		if err := os.MkdirAll(dstPath, 0o755); err != nil {
			return err
		}
		entries, err := srcCli.ReadDir(srcPath)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if err := downloadRemoteToLocal(srcCli, path.Join(srcPath, e.Name()), dstPath); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := srcCli.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

func copyRemoteToRemote(srcCli *pkgsftp.Client, srcPath string, dstCli *pkgsftp.Client, dstDir string) error {
	info, err := srcCli.Stat(srcPath)
	if err != nil {
		return err
	}
	dstPath := path.Join(dstDir, path.Base(srcPath))
	if info.IsDir() {
		if err := dstCli.MkdirAll(dstPath); err != nil {
			return err
		}
		entries, err := srcCli.ReadDir(srcPath)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if err := copyRemoteToRemote(srcCli, path.Join(srcPath, e.Name()), dstCli, dstPath); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := srcCli.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := dstCli.Create(dstPath)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

func copyLocalToLocal(srcPath, dstDir string) error {
	info, err := os.Stat(srcPath)
	if err != nil {
		return err
	}
	dstPath := filepath.Join(dstDir, filepath.Base(srcPath))
	if info.IsDir() {
		if err := os.MkdirAll(dstPath, 0o755); err != nil {
			return err
		}
		entries, err := os.ReadDir(srcPath)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if err := copyLocalToLocal(filepath.Join(srcPath, e.Name()), dstPath); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

func parseSigner(pemBytes []byte, passphrase string) (ssh.Signer, error) {
	if passphrase != "" {
		return ssh.ParsePrivateKeyWithPassphrase(pemBytes, []byte(passphrase))
	}
	return ssh.ParsePrivateKey(pemBytes)
}

func expandTilde(p string) string {
	if p == "~" {
		if h, err := os.UserHomeDir(); err == nil {
			return h
		}
	}
	if strings.HasPrefix(p, "~/") {
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, p[2:])
		}
	}
	return p
}

func fileKind(name string, isDir bool) string {
	if isDir {
		return "folder"
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), ".")
	if ext == "" {
		return "file"
	}
	return ext
}

func sortEntries(entries []FileEntry) {
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
}
