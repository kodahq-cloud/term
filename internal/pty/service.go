package pty

import (
	"errors"
	"os"
	"os/exec"
	"strings"
	"sync"

	"github.com/kodahq-cloud/term/internal/store"
)

// Emitter sends backend events to the frontend (wired to wailsApp.Event.Emit).
type Emitter func(name string, data any)

type ptySession interface {
	write(data []byte) error
	resize(cols, rows uint16) error
	completePath(prefix string, onlyDirs bool) ([]string, error)
	close() error
}

type Service struct {
	mu       sync.Mutex
	sessions map[string]ptySession
	emit     Emitter
	store    *store.Service
}

func NewService(storeSvc *store.Service) *Service {
	return &Service{
		sessions: make(map[string]ptySession),
		store:    storeSvc,
	}
}

func (s *Service) SetEmitter(emit Emitter) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.emit = emit
}

func (s *Service) getEmitter() Emitter {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.emit
}

func (s *Service) replaceSession(id string, curr ptySession) {
	s.mu.Lock()
	old := s.sessions[id]
	s.sessions[id] = curr
	s.mu.Unlock()
	if old != nil {
		_ = old.close()
	}
}

func (s *Service) isActiveSession(id string, curr ptySession) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sessions[id] == curr
}

func (s *Service) removeIfActive(id string, curr ptySession) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sessions[id] == curr {
		delete(s.sessions, id)
		return true
	}
	return false
}

// OpenHostSession opens a native Go SSH PTY session using credentials saved for hostID.
func (s *Service) OpenHostSession(id, hostID string, cols, rows uint16) error {
	params, err := s.resolveHostParams(hostID)
	if err != nil {
		return err
	}
	return s.openSSHSession(id, params, cols, rows)
}

func (s *Service) WriteSession(id, data string) error {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	s.mu.Unlock()
	if !ok {
		return errors.New("session not found")
	}
	return sess.write([]byte(data))
}

func (s *Service) ResizeSession(id string, cols, rows uint16) error {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	s.mu.Unlock()
	if !ok {
		return errors.New("session not found")
	}
	return sess.resize(cols, rows)
}

// CompletePath returns folder/file completions matching prefix on the active session.
func (s *Service) CompletePath(id, prefix string, onlyDirs bool) ([]string, error) {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	s.mu.Unlock()
	if !ok {
		return nil, nil
	}
	return sess.completePath(prefix, onlyDirs)
}

func (s *Service) CloseSession(id string) error {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	if ok {
		delete(s.sessions, id)
	}
	s.mu.Unlock()
	if !ok {
		return nil
	}
	return sess.close()
}

func buildLocalShellCommand() *exec.Cmd {
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
	}
	cmd := exec.Command(shell)
	cmd.Env = append(os.Environ(), "TERM=xterm-256color")
	return cmd
}

func completeLocalPath(prefix string, onlyDirs bool) []string {
	dir, base, displayDir := splitCompletionPrefix(prefix)
	dir = expandTilde(dir)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	showHidden := strings.HasPrefix(base, ".")
	out := make([]string, 0, 16)
	for _, entry := range entries {
		name := entry.Name()
		if !showHidden && strings.HasPrefix(name, ".") {
			continue
		}
		if base != "" && !strings.HasPrefix(name, base) {
			continue
		}
		isDir := entry.IsDir()
		if onlyDirs && !isDir {
			continue
		}
		if isDir {
			name += "/"
		}
		out = append(out, displayDir+name)
		if len(out) >= 30 {
			break
		}
	}
	return out
}
