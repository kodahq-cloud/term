//go:build !windows

package pty

import (
	"encoding/base64"
	"errors"
	"io"
	"os"
	"os/exec"

	creackpty "github.com/creack/pty"
)

type session struct {
	ptmx *os.File
	cmd  *exec.Cmd
}

// OpenSession starts a PTY session. With host set it invokes the system ssh
// client so ~/.ssh/config, agent and keys keep working; otherwise a local shell.
func (s *Service) OpenSession(id, host, user string, port int, identity string, cols, rows uint16) error {
	cmd := buildCommand(host, user, port, identity)
	size := &creackpty.Winsize{Rows: rows, Cols: cols}
	ptmx, err := creackpty.StartWithSize(cmd, size)
	if err != nil {
		return err
	}

	curr := &session{ptmx: ptmx, cmd: cmd}
	s.mu.Lock()
	if old, ok := s.sessions[id]; ok {
		_ = old.ptmx.Close()
		if old.cmd.Process != nil {
			_ = old.cmd.Process.Kill()
		}
	}
	s.sessions[id] = curr
	s.mu.Unlock()

	dataEvt := "pty-data-" + id
	exitEvt := "pty-exit-" + id

	go func() {
		buf := make([]byte, 8192)
		for {
			n, err := ptmx.Read(buf)
			if n > 0 {
				s.mu.Lock()
				active := s.sessions[id] == curr
				s.mu.Unlock()
				if active {
					if emit := s.getEmitter(); emit != nil {
						emit(dataEvt, base64.StdEncoding.EncodeToString(buf[:n]))
					}
				}
			}
			if err != nil {
				if !errors.Is(err, io.EOF) {
					// PTY closed or process exited.
				}
				break
			}
		}
		_ = cmd.Wait()
		s.mu.Lock()
		stillActive := s.sessions[id] == curr
		if stillActive {
			delete(s.sessions, id)
		}
		s.mu.Unlock()
		if stillActive {
			if emit := s.getEmitter(); emit != nil {
				emit(exitEvt, nil)
			}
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
	_, err := sess.ptmx.Write([]byte(data))
	return err
}

func (s *Service) ResizeSession(id string, cols, rows uint16) error {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	s.mu.Unlock()
	if !ok {
		return errors.New("session not found")
	}
	return creackpty.Setsize(sess.ptmx, &creackpty.Winsize{Rows: rows, Cols: cols})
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
	_ = sess.ptmx.Close()
	if sess.cmd.Process != nil {
		_ = sess.cmd.Process.Kill()
	}
	return nil
}
