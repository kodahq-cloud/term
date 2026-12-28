package portfwd

import (
	"encoding/binary"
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

	"github.com/kodahq-cloud/term/internal/store"
	"golang.org/x/crypto/ssh"
)

// Emitter sends backend events to the frontend (wired to wailsApp.Event.Emit).
type Emitter func(name string, data any)

type TunnelStatus struct {
	ID     string `json:"id"`
	Status string `json:"status"` // "idle" | "connecting" | "active" | "error"
	Error  string `json:"error,omitempty"`
}

type tunnel struct {
	id        string
	client    *ssh.Client
	listener  net.Listener
	done      chan struct{}
	closeOnce sync.Once
}

func (t *tunnel) stop() {
	t.closeOnce.Do(func() {
		close(t.done)
		if t.listener != nil {
			_ = t.listener.Close()
		}
		if t.client != nil {
			_ = t.client.Close()
		}
	})
}

type Service struct {
	store    *store.Service
	mu       sync.Mutex
	tunnels  map[string]*tunnel
	statuses map[string]TunnelStatus
	emit     Emitter
}

func NewService(storeSvc *store.Service) *Service {
	return &Service{
		store:    storeSvc,
		tunnels:  make(map[string]*tunnel),
		statuses: make(map[string]TunnelStatus),
	}
}

func (s *Service) SetEmitter(emit Emitter) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.emit = emit
}

func (s *Service) setStatus(id, status, errMsg string) {
	st := TunnelStatus{ID: id, Status: status, Error: errMsg}
	s.mu.Lock()
	s.statuses[id] = st
	emit := s.emit
	s.mu.Unlock()
	if emit != nil {
		emit("portfwd-status", st)
	}
}

func (s *Service) ListStatuses() map[string]TunnelStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]TunnelStatus, len(s.statuses))
	for k, v := range s.statuses {
		out[k] = v
	}
	return out
}

func (s *Service) Close() {
	s.mu.Lock()
	active := make([]*tunnel, 0, len(s.tunnels))
	for id, t := range s.tunnels {
		active = append(active, t)
		delete(s.tunnels, id)
	}
	s.mu.Unlock()
	for _, t := range active {
		t.stop()
	}
}

func (s *Service) Stop(id string) error {
	s.mu.Lock()
	t, ok := s.tunnels[id]
	if ok {
		delete(s.tunnels, id)
	}
	s.mu.Unlock()
	if ok && t != nil {
		t.stop()
	}
	s.setStatus(id, "idle", "")
	return nil
}

func (s *Service) Start(id string) error {
	if s.store == nil {
		return errors.New("store service not configured")
	}
	rule, err := s.store.GetPortForwardByID(id)
	if err != nil {
		return fmt.Errorf("load port forward rule: %w", err)
	}

	// Stop existing tunnel with same ID if running.
	_ = s.Stop(id)
	s.setStatus(id, "connecting", "")

	client, err := s.dialHost(rule.HostID)
	if err != nil {
		s.setStatus(id, "error", err.Error())
		return err
	}

	bindAddr := strings.TrimSpace(rule.BindAddress)
	if bindAddr == "" {
		bindAddr = "127.0.0.1"
	}
	remoteHost := strings.TrimSpace(rule.RemoteHost)
	if remoteHost == "" {
		remoteHost = "127.0.0.1"
	}

	var ln net.Listener
	switch rule.Kind {
	case "local":
		if rule.LocalPort <= 0 || rule.LocalPort > 65535 {
			_ = client.Close()
			err = errors.New("local port must be between 1 and 65535")
			s.setStatus(id, "error", err.Error())
			return err
		}
		if rule.RemotePort <= 0 || rule.RemotePort > 65535 {
			_ = client.Close()
			err = errors.New("remote port must be between 1 and 65535")
			s.setStatus(id, "error", err.Error())
			return err
		}
		ln, err = net.Listen("tcp", net.JoinHostPort(bindAddr, strconv.Itoa(rule.LocalPort)))
	case "remote":
		if rule.RemotePort <= 0 || rule.RemotePort > 65535 {
			_ = client.Close()
			err = errors.New("remote port must be between 1 and 65535")
			s.setStatus(id, "error", err.Error())
			return err
		}
		if rule.LocalPort <= 0 || rule.LocalPort > 65535 {
			_ = client.Close()
			err = errors.New("local port must be between 1 and 65535")
			s.setStatus(id, "error", err.Error())
			return err
		}
		ln, err = client.Listen("tcp", net.JoinHostPort(bindAddr, strconv.Itoa(rule.RemotePort)))
	case "dynamic":
		if rule.LocalPort <= 0 || rule.LocalPort > 65535 {
			_ = client.Close()
			err = errors.New("local port must be between 1 and 65535")
			s.setStatus(id, "error", err.Error())
			return err
		}
		ln, err = net.Listen("tcp", net.JoinHostPort(bindAddr, strconv.Itoa(rule.LocalPort)))
	default:
		_ = client.Close()
		err = fmt.Errorf("unsupported forwarding type: %s", rule.Kind)
		s.setStatus(id, "error", err.Error())
		return err
	}

	if err != nil {
		_ = client.Close()
		s.setStatus(id, "error", err.Error())
		return err
	}

	t := &tunnel{
		id:       id,
		client:   client,
		listener: ln,
		done:     make(chan struct{}),
	}

	s.mu.Lock()
	s.tunnels[id] = t
	s.mu.Unlock()

	s.setStatus(id, "active", "")

	// Keepalive loop
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-t.done:
				return
			case <-ticker.C:
				if _, _, kErr := client.SendRequest("keepalive@openssh.com", true, nil); kErr != nil {
					s.handleTunnelFailure(t, fmt.Sprintf("SSH connection lost: %v", kErr))
					return
				}
			}
		}
	}()

	// Accept loop
	go func() {
		for {
			conn, aErr := ln.Accept()
			if aErr != nil {
				select {
				case <-t.done:
					return
				default:
					s.handleTunnelFailure(t, aErr.Error())
					return
				}
			}
			switch rule.Kind {
			case "local":
				target := net.JoinHostPort(remoteHost, strconv.Itoa(rule.RemotePort))
				go pipeViaDial(conn, func() (net.Conn, error) {
					return client.Dial("tcp", target)
				})
			case "remote":
				target := net.JoinHostPort(remoteHost, strconv.Itoa(rule.LocalPort))
				go pipeViaDial(conn, func() (net.Conn, error) {
					return net.DialTimeout("tcp", target, 10*time.Second)
				})
			case "dynamic":
				go handleSOCKS5(conn, client)
			}
		}
	}()

	return nil
}

func (s *Service) handleTunnelFailure(t *tunnel, errMsg string) {
	t.stop()
	s.mu.Lock()
	isCurrent := s.tunnels[t.id] == t
	if isCurrent {
		delete(s.tunnels, t.id)
	}
	s.mu.Unlock()
	if isCurrent {
		s.setStatus(t.id, "error", errMsg)
	}
}

func pipeViaDial(src net.Conn, dial func() (net.Conn, error)) {
	defer func() { _ = src.Close() }()
	dst, err := dial()
	if err != nil {
		return
	}
	defer func() { _ = dst.Close() }()

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(dst, src)
		if tc, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = tc.CloseWrite()
		}
	}()
	go func() {
		defer wg.Done()
		_, _ = io.Copy(src, dst)
		if tc, ok := src.(interface{ CloseWrite() error }); ok {
			_ = tc.CloseWrite()
		}
	}()
	wg.Wait()
}

// Minimal SOCKS5 server (no-auth, CONNECT only) for dynamic (-D) port forwarding.
func handleSOCKS5(conn net.Conn, client *ssh.Client) {
	defer func() { _ = conn.Close() }()

	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
	header := make([]byte, 2)
	if _, err := io.ReadFull(conn, header); err != nil || header[0] != 0x05 {
		return
	}
	nMethods := int(header[1])
	methods := make([]byte, nMethods)
	if _, err := io.ReadFull(conn, methods); err != nil {
		return
	}
	// Reply: version 5, no authentication required (0x00)
	if _, err := conn.Write([]byte{0x05, 0x00}); err != nil {
		return
	}

	req := make([]byte, 4)
	if _, err := io.ReadFull(conn, req); err != nil || req[0] != 0x05 {
		return
	}
	if req[1] != 0x01 { // only CONNECT supported
		_, _ = conn.Write([]byte{0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}

	var host string
	switch req[3] {
	case 0x01: // IPv4
		addr := make([]byte, 4)
		if _, err := io.ReadFull(conn, addr); err != nil {
			return
		}
		host = net.IP(addr).String()
	case 0x03: // Domain name
		lenBuf := make([]byte, 1)
		if _, err := io.ReadFull(conn, lenBuf); err != nil {
			return
		}
		domain := make([]byte, int(lenBuf[0]))
		if _, err := io.ReadFull(conn, domain); err != nil {
			return
		}
		host = string(domain)
	case 0x04: // IPv6
		addr := make([]byte, 16)
		if _, err := io.ReadFull(conn, addr); err != nil {
			return
		}
		host = net.IP(addr).String()
	default:
		_, _ = conn.Write([]byte{0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}

	portBuf := make([]byte, 2)
	if _, err := io.ReadFull(conn, portBuf); err != nil {
		return
	}
	port := binary.BigEndian.Uint16(portBuf)
	target := net.JoinHostPort(host, strconv.Itoa(int(port)))

	dst, err := client.Dial("tcp", target)
	if err != nil {
		_, _ = conn.Write([]byte{0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
		return
	}
	defer func() { _ = dst.Close() }()

	// Success reply
	if _, err := conn.Write([]byte{0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0}); err != nil {
		return
	}
	_ = conn.SetDeadline(time.Time{})

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(dst, conn)
		if cw, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = cw.CloseWrite()
		}
	}()
	go func() {
		defer wg.Done()
		_, _ = io.Copy(conn, dst)
		if cw, ok := conn.(interface{ CloseWrite() error }); ok {
			_ = cw.CloseWrite()
		}
	}()
	wg.Wait()
}

func (s *Service) dialHost(hostID string) (*ssh.Client, error) {
	host, err := s.store.GetHostByID(hostID)
	if err != nil {
		return nil, fmt.Errorf("load host: %w", err)
	}
	rawHost := strings.TrimSpace(host.Host)
	if rawHost == "" {
		return nil, errors.New("host address is empty")
	}
	user := strings.TrimSpace(host.User)
	if user == "" {
		user = "root"
	}

	var privateKey, passphrase, password string
	switch host.AuthType {
	case "password":
		password = host.Password
	case "private_key":
		privateKey = host.PrivateKey
		passphrase = host.Passphrase
	case "identity_file":
		// handled via host.Identity
	default: // "keychain"
		if host.KeychainID != nil && *host.KeychainID != "" {
			kc, kcErr := s.store.GetKeychainItemByID(*host.KeychainID)
			if kcErr == nil {
				if kc.Username != "" {
					user = kc.Username
				}
				if kc.Kind == "private_key" && kc.PrivateKey != "" {
					privateKey = kc.PrivateKey
					passphrase = kc.Passphrase
				} else if kc.Kind == "credentials" {
					if kc.LinkedKeyID != nil && *kc.LinkedKeyID != "" {
						if keyItem, kErr := s.store.GetKeychainItemByID(*kc.LinkedKeyID); kErr == nil && keyItem.PrivateKey != "" {
							privateKey = keyItem.PrivateKey
							passphrase = keyItem.Passphrase
						}
					}
					password = kc.Password
				}
			}
		}
	}

	resolvedHost, resolvedUser, resolvedPort := resolveSSHConfig(rawHost, user, host.Port)
	if resolvedPort <= 0 {
		resolvedPort = 22
	}

	authMethods := make([]ssh.AuthMethod, 0, 4)
	if strings.TrimSpace(privateKey) != "" {
		signer, pErr := parseSigner([]byte(privateKey), passphrase)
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
		data, rErr := os.ReadFile(keyPath)
		if rErr != nil {
			return nil, fmt.Errorf("read identity file %s: %w", keyPath, rErr)
		}
		signer, pErr := parseSigner(data, passphrase)
		if pErr != nil {
			return nil, fmt.Errorf("parse identity file %s: %w", keyPath, pErr)
		}
		authMethods = append(authMethods, ssh.PublicKeys(signer))
	}
	if len(authMethods) == 0 {
		if home, hErr := os.UserHomeDir(); hErr == nil {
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
		return nil, fmt.Errorf("no authentication method configured for host %q", host.Name)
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
		return nil, fmt.Errorf("ssh connect to %s: %w", addr, err)
	}
	return client, nil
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
