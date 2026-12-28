package pty

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

type sshConnParams struct {
	host       string
	user       string
	port       int
	identity   string
	password   string
	privateKey string
	passphrase string
	hostName   string
}

type sshSession struct {
	client    *ssh.Client
	sess      *ssh.Session
	stdin     io.WriteCloser
	done      chan struct{}
	closeOnce sync.Once
}

func (s *sshSession) write(data []byte) error {
	if s.stdin == nil {
		return errors.New("ssh stdin unavailable")
	}
	_, err := s.stdin.Write(data)
	return err
}

func (s *sshSession) resize(cols, rows uint16) error {
	if s.sess == nil {
		return errors.New("ssh session unavailable")
	}
	if cols == 0 {
		cols = 80
	}
	if rows == 0 {
		rows = 24
	}
	return s.sess.WindowChange(int(rows), int(cols))
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}

func splitCompletionPrefix(prefix string) (dir, base, displayDir string) {
	if prefix == "" {
		return ".", "", ""
	}
	if strings.HasSuffix(prefix, "/") {
		return prefix, "", prefix
	}
	idx := strings.LastIndex(prefix, "/")
	if idx < 0 {
		return ".", prefix, ""
	}
	if idx == 0 {
		return "/", prefix[1:], "/"
	}
	return prefix[:idx], prefix[idx+1:], prefix[:idx+1]
}

func (s *sshSession) completePath(prefix string, onlyDirs bool) ([]string, error) {
	if s.client == nil {
		return nil, nil
	}
	dir, base, displayDir := splitCompletionPrefix(prefix)
	onlyFlag := "0"
	if onlyDirs {
		onlyFlag = "1"
	}

	const script = `d="$1"; b="$2"; only="$3"
case "$d" in
  "~") d="$HOME" ;;
  "~/"*) d="$HOME/${d#\~/}" ;;
esac
[ -d "$d" ] || exit 0
cd "$d" 2>/dev/null || exit 0
if [ -z "$b" ]; then
  set -- *
else
  set -- "$b"*
fi
count=0
for f in "$@"; do
  [ -e "$f" ] || continue
  [ "$f" = "." ] || [ "$f" = ".." ] && continue
  if [ -d "$f" ]; then
    printf '%s/\n' "$f"
    count=$((count + 1))
  elif [ "$only" != "1" ]; then
    printf '%s\n' "$f"
    count=$((count + 1))
  fi
  [ "$count" -ge 30 ] && break
done
exit 0`

	sess, err := s.client.NewSession()
	if err != nil {
		return nil, nil
	}
	defer func() { _ = sess.Close() }()

	type result struct {
		out []byte
		err error
	}
	ch := make(chan result, 1)
	cmd := "sh -c " + shellQuote(script) + " _ " + shellQuote(dir) + " " + shellQuote(base) + " " + shellQuote(onlyFlag)
	go func() {
		out, oErr := sess.Output(cmd)
		ch <- result{out: out, err: oErr}
	}()

	var res result
	select {
	case res = <-ch:
	case <-time.After(2 * time.Second):
		_ = sess.Close()
		return nil, nil
	}
	if res.err != nil || len(res.out) == 0 {
		return nil, nil
	}

	lines := strings.Split(strings.TrimRight(string(res.out), "\r\n"), "\n")
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimRight(line, "\r")
		if line == "" {
			continue
		}
		out = append(out, displayDir+line)
	}
	return out, nil
}

func (s *sshSession) close() error {
	var firstErr error
	s.closeOnce.Do(func() {
		close(s.done)
		if s.stdin != nil {
			_ = s.stdin.Close()
		}
		if s.sess != nil {
			if err := s.sess.Close(); err != nil && firstErr == nil {
				firstErr = err
			}
		}
		if s.client != nil {
			if err := s.client.Close(); err != nil && firstErr == nil {
				firstErr = err
			}
		}
	})
	return firstErr
}

func (s *Service) resolveHostParams(hostID string) (*sshConnParams, error) {
	if s.store == nil {
		return nil, errors.New("store service not configured")
	}
	host, err := s.store.GetHostByID(hostID)
	if err != nil {
		return nil, fmt.Errorf("load host: %w", err)
	}

	params := &sshConnParams{
		host:     strings.TrimSpace(host.Host),
		user:     strings.TrimSpace(host.User),
		port:     host.Port,
		identity: strings.TrimSpace(host.Identity),
		hostName: host.Name,
	}
	if params.user == "" {
		params.user = "root"
	}

	switch host.AuthType {
	case "password":
		params.password = host.Password
	case "private_key":
		params.privateKey = host.PrivateKey
		params.passphrase = host.Passphrase
	case "identity_file":
		// handled via params.identity
	default: // "keychain"
		if host.KeychainID != nil && *host.KeychainID != "" {
			kc, kcErr := s.store.GetKeychainItemByID(*host.KeychainID)
			if kcErr == nil {
				if kc.Username != "" {
					params.user = kc.Username
				}
				if kc.Kind == "private_key" && kc.PrivateKey != "" {
					params.privateKey = kc.PrivateKey
					params.passphrase = kc.Passphrase
				} else if kc.Kind == "credentials" {
					if kc.LinkedKeyID != nil && *kc.LinkedKeyID != "" {
						if keyItem, kErr := s.store.GetKeychainItemByID(*kc.LinkedKeyID); kErr == nil && keyItem.PrivateKey != "" {
							params.privateKey = keyItem.PrivateKey
							params.passphrase = keyItem.Passphrase
						}
					}
					params.password = kc.Password
				}
			}
		}
	}

	return params, nil
}

func buildSSHAuthMethods(p *sshConnParams) ([]ssh.AuthMethod, error) {
	authMethods := make([]ssh.AuthMethod, 0, 4)

	if strings.TrimSpace(p.privateKey) != "" {
		signer, err := parseSigner([]byte(p.privateKey), p.passphrase)
		if err != nil {
			return nil, fmt.Errorf("parse private key: %w", err)
		}
		authMethods = append(authMethods, ssh.PublicKeys(signer))
	}

	if p.password != "" {
		pw := p.password
		authMethods = append(authMethods, ssh.Password(pw))
		authMethods = append(authMethods, ssh.KeyboardInteractive(func(_, _ string, questions []string, _ []bool) ([]string, error) {
			answers := make([]string, len(questions))
			for i := range answers {
				answers[i] = pw
			}
			return answers, nil
		}))
	}

	if len(authMethods) == 0 && strings.TrimSpace(p.identity) != "" {
		keyPath := expandTilde(strings.TrimSpace(p.identity))
		data, err := os.ReadFile(keyPath)
		if err != nil {
			return nil, fmt.Errorf("read identity file %s: %w", keyPath, err)
		}
		signer, err := parseSigner(data, p.passphrase)
		if err != nil {
			return nil, fmt.Errorf("parse identity file %s: %w", keyPath, err)
		}
		authMethods = append(authMethods, ssh.PublicKeys(signer))
	}

	if len(authMethods) == 0 {
		if home, err := os.UserHomeDir(); err == nil {
			for _, name := range []string{"id_ed25519", "id_rsa", "id_ecdsa"} {
				keyPath := filepath.Join(home, ".ssh", name)
				data, rErr := os.ReadFile(keyPath)
				if rErr != nil {
					continue
				}
				if signer, pErr := parseSigner(data, ""); pErr == nil {
					authMethods = append(authMethods, ssh.PublicKeys(signer))
				}
			}
		}
	}

	if len(authMethods) == 0 {
		if p.hostName != "" {
			return nil, fmt.Errorf("no authentication method configured for host %q — set a password, private key, or link a Keychain item", p.hostName)
		}
		return nil, errors.New("no authentication method configured — set a password, private key, or link a Keychain item")
	}

	return authMethods, nil
}

func (s *Service) openSSHSession(id string, p *sshConnParams, cols, rows uint16) error {
	if strings.TrimSpace(p.host) == "" {
		return errors.New("host is required")
	}
	user := strings.TrimSpace(p.user)
	if user == "" {
		user = "root"
	}

	resolvedHost, resolvedUser, resolvedPort := resolveSSHConfig(strings.TrimSpace(p.host), user, p.port)
	if resolvedPort <= 0 {
		resolvedPort = 22
	}

	authMethods, err := buildSSHAuthMethods(p)
	if err != nil {
		return err
	}

	cfg := &ssh.ClientConfig{
		User:            resolvedUser,
		Auth:            authMethods,
		HostKeyCallback: ssh.InsecureIgnoreHostKey(),
		Timeout:         15 * time.Second,
	}

	addr := net.JoinHostPort(resolvedHost, strconv.Itoa(resolvedPort))
	client, err := ssh.Dial("tcp", addr, cfg)
	if err != nil {
		return fmt.Errorf("ssh connect to %s: %w", addr, err)
	}

	sess, err := client.NewSession()
	if err != nil {
		_ = client.Close()
		return fmt.Errorf("open ssh session: %w", err)
	}

	if cols == 0 {
		cols = 80
	}
	if rows == 0 {
		rows = 24
	}
	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}
	if err := sess.RequestPty("xterm-256color", int(rows), int(cols), modes); err != nil {
		_ = sess.Close()
		_ = client.Close()
		return fmt.Errorf("request pty: %w", err)
	}

	stdin, err := sess.StdinPipe()
	if err != nil {
		_ = sess.Close()
		_ = client.Close()
		return fmt.Errorf("ssh stdin pipe: %w", err)
	}
	stdout, err := sess.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		_ = sess.Close()
		_ = client.Close()
		return fmt.Errorf("ssh stdout pipe: %w", err)
	}
	stderr, err := sess.StderrPipe()
	if err != nil {
		_ = stdin.Close()
		_ = sess.Close()
		_ = client.Close()
		return fmt.Errorf("ssh stderr pipe: %w", err)
	}

	if err := sess.Shell(); err != nil {
		_ = stdin.Close()
		_ = sess.Close()
		_ = client.Close()
		return fmt.Errorf("start ssh shell: %w", err)
	}

	curr := &sshSession{
		client: client,
		sess:   sess,
		stdin:  stdin,
		done:   make(chan struct{}),
	}
	s.replaceSession(id, curr)

	dataEvt := "pty-data-" + id
	exitEvt := "pty-exit-" + id

	// Keepalive loop equivalent to ServerAliveInterval=30.
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-curr.done:
				return
			case <-ticker.C:
				_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
				if err != nil {
					return
				}
			}
		}
	}()

	batcher := newPTYBatcher(func(b64 string) {
		if s.isActiveSession(id, curr) {
			if emit := s.getEmitter(); emit != nil {
				emit(dataEvt, b64)
			}
		}
	})

	stream := func(r io.Reader) {
		buf := make([]byte, ptyReadBufSize)
		for {
			n, rErr := r.Read(buf)
			if n > 0 {
				batcher.Write(buf[:n])
			}
			if rErr != nil {
				return
			}
		}
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		stream(stdout)
	}()
	go func() {
		defer wg.Done()
		stream(stderr)
	}()

	go func() {
		wg.Wait()
		batcher.Close()
		_ = sess.Wait()
		_ = curr.close()
		if s.removeIfActive(id, curr) {
			if emit := s.getEmitter(); emit != nil {
				emit(exitEvt, nil)
			}
		}
	}()

	return nil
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
	cmd := exec.Command("ssh", "-G", target)
	hideCmdWindow(cmd)
	out, err := cmd.Output()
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
