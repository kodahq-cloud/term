package pty

import (
	"encoding/base64"
	"sync"
	"time"
)

const (
	ptyReadBufSize   = 32 * 1024
	ptyBatchMaxBytes = 64 * 1024
	ptyFlushInterval = 12 * time.Millisecond
)

// ptyBatcher coalesces bursty PTY/SSH output chunks into larger base64-encoded
// IPC events to avoid flooding the webview bridge and Go GC.
type ptyBatcher struct {
	mu     sync.Mutex
	buf    []byte
	emitFn func(string)
	done   chan struct{}
	once   sync.Once
}

func newPTYBatcher(emitFn func(string)) *ptyBatcher {
	b := &ptyBatcher{
		buf:    make([]byte, 0, ptyBatchMaxBytes),
		emitFn: emitFn,
		done:   make(chan struct{}),
	}
	go b.loop()
	return b
}

func (b *ptyBatcher) loop() {
	ticker := time.NewTicker(ptyFlushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-b.done:
			return
		case <-ticker.C:
			b.Flush()
		}
	}
}

func (b *ptyBatcher) Write(p []byte) {
	if len(p) == 0 {
		return
	}
	var payload string
	b.mu.Lock()
	b.buf = append(b.buf, p...)
	if len(b.buf) >= ptyBatchMaxBytes {
		payload = base64.StdEncoding.EncodeToString(b.buf)
		b.buf = b.buf[:0]
	}
	b.mu.Unlock()
	if payload != "" && b.emitFn != nil {
		b.emitFn(payload)
	}
}

func (b *ptyBatcher) Flush() {
	var payload string
	b.mu.Lock()
	if len(b.buf) > 0 {
		payload = base64.StdEncoding.EncodeToString(b.buf)
		b.buf = b.buf[:0]
	}
	b.mu.Unlock()
	if payload != "" && b.emitFn != nil {
		b.emitFn(payload)
	}
}

func (b *ptyBatcher) Close() {
	b.once.Do(func() {
		close(b.done)
		b.Flush()
	})
}
