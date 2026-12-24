package pty

import (
	"os"
	"os/exec"
	"strconv"
	"sync"
)

// Emitter sends backend events to the frontend (wired to wailsApp.Event.Emit).
type Emitter func(name string, data any)

type Service struct {
	mu       sync.Mutex
	sessions map[string]*session
	emit     Emitter
}

func NewService() *Service {
	return &Service{
		sessions: make(map[string]*session),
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

func buildCommand(host, user string, port int, identity string) *exec.Cmd {
	var cmd *exec.Cmd
	if host != "" {
		args := []string{"-o", "ServerAliveInterval=30"}
		if port > 0 {
			args = append(args, "-p", strconv.Itoa(port))
		}
		if identity != "" {
			args = append(args, "-i", identity)
		}
		target := host
		if user != "" {
			target = user + "@" + host
		}
		args = append(args, target)
		cmd = exec.Command("ssh", args...)
	} else {
		shell := os.Getenv("SHELL")
		if shell == "" {
			shell = "/bin/sh"
		}
		cmd = exec.Command(shell)
	}
	cmd.Env = append(os.Environ(), "TERM=xterm-256color")
	return cmd
}
