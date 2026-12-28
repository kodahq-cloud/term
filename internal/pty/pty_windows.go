//go:build windows

package pty

import (
	"io"
	"os/exec"
	"syscall"
)

type localSession struct {
	stdin io.WriteCloser
	cmd   *exec.Cmd
}

func (s *localSession) write(data []byte) error {
	_, err := s.stdin.Write(data)
	return err
}

func (s *localSession) resize(cols, rows uint16) error {
	return nil
}

func (s *localSession) completePath(prefix string, onlyDirs bool) ([]string, error) {
	return completeLocalPath(prefix, onlyDirs), nil
}

func (s *localSession) close() error {
	_ = s.stdin.Close()
	if s.cmd.Process != nil {
		_ = s.cmd.Process.Kill()
	}
	return nil
}

func hideCmdWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

// OpenSession starts a local shell session or, when host is set, a native Go SSH PTY session.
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
	hideCmdWindow(cmd)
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

	curr := &localSession{stdin: stdin, cmd: cmd}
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
			n, err := stdout.Read(buf)
			if n > 0 {
				batcher.Write(buf[:n])
			}
			if err != nil {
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
