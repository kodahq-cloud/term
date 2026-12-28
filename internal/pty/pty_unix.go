//go:build !windows

package pty

import (
	"errors"
	"io"
	"os"
	"os/exec"

	creackpty "github.com/creack/pty"
)

type localSession struct {
	ptmx *os.File
	cmd  *exec.Cmd
}

func (s *localSession) write(data []byte) error {
	_, err := s.ptmx.Write(data)
	return err
}

func (s *localSession) resize(cols, rows uint16) error {
	return creackpty.Setsize(s.ptmx, &creackpty.Winsize{Rows: rows, Cols: cols})
}

func (s *localSession) completePath(prefix string, onlyDirs bool) ([]string, error) {
	return completeLocalPath(prefix, onlyDirs), nil
}

func (s *localSession) close() error {
	_ = s.ptmx.Close()
	if s.cmd.Process != nil {
		_ = s.cmd.Process.Kill()
	}
	return nil
}

func hideCmdWindow(_ *exec.Cmd) {}

// OpenSession starts a local PTY session or, when host is set, a native Go SSH PTY session.
func (s *Service) OpenSession(id, host, user string, port int, identity string, cols, rows uint16) error {
	if host != "" {
		return s.openSSHSession(id, &sshConnParams{
			host:     host,
			user:     user,
			port:     port,
			identity: identity,
		}, cols, rows)
	}

	cmd := buildLocalShellCommand()
	size := &creackpty.Winsize{Rows: rows, Cols: cols}
	ptmx, err := creackpty.StartWithSize(cmd, size)
	if err != nil {
		return err
	}

	curr := &localSession{ptmx: ptmx, cmd: cmd}
	s.replaceSession(id, curr)

	dataEvt := "pty-data-" + id
	exitEvt := "pty-exit-" + id

	go func() {
		batcher := newPTYBatcher(func(b64 string) {
			if s.isActiveSession(id, curr) {
				if emit := s.getEmitter(); emit != nil {
					emit(dataEvt, b64)
				}
			}
		})
		buf := make([]byte, ptyReadBufSize)
		for {
			n, err := ptmx.Read(buf)
			if n > 0 {
				batcher.Write(buf[:n])
			}
			if err != nil {
				if !errors.Is(err, io.EOF) {
					// PTY closed or process exited.
				}
				break
			}
		}
		batcher.Close()
		_ = cmd.Wait()
		if s.removeIfActive(id, curr) {
			if emit := s.getEmitter(); emit != nil {
				emit(exitEvt, nil)
			}
		}
	}()

	return nil
}
