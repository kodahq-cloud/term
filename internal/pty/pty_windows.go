//go:build windows

package pty

import (
	"encoding/base64"
	"errors"
	"io"
	"os/exec"
)

type session struct {
	stdin io.WriteCloser
	cmd   *exec.Cmd
}

// OpenSession starts a shell or ssh session on Windows using standard pipes.
func (s *Service) OpenSession(id, host, user string, port int, identity string, cols, rows uint16) error {
	cmd := buildCommand(host, user, port, identity)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		return err
	}

	s.mu.Lock()
	if old, ok := s.sessions[id]; ok {
		_ = old.stdin.Close()
		if old.cmd.Process != nil {
			_ = old.cmd.Process.Kill()
		}
	}
	s.sessions[id] = &session{stdin: stdin, cmd: cmd}
	s.mu.Unlock()

	dataEvt := "pty-data-" + id
	exitEvt := "pty-exit-" + id

	go func() {
		buf := make([]byte, 8192)
		for {
			n, err := stdout.Read(buf)
			if n > 0 {
				if emit := s.getEmitter(); emit != nil {
					emit(dataEvt, base64.StdEncoding.EncodeToString(buf[:n]))
				}
			}
			if err != nil {
				break
			}
		}
		_ = cmd.Wait()
		if emit := s.getEmitter(); emit != nil {
			emit(exitEvt, nil)
		}
	}()

	return nil
}

func (s *Service) WriteSession(id, data string) error {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	s.mu.Unlock()
	if !ok {
		return errors.New("session not found")
	}
	_, err := sess.stdin.Write([]byte(data))
	return err
}

func (s *Service) ResizeSession(id string, cols, rows uint16) error {
	return nil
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
	_ = sess.stdin.Close()
	if sess.cmd.Process != nil {
		_ = sess.cmd.Process.Kill()
	}
	return nil
}
