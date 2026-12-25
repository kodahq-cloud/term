import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { getSuggestions, loadCommandHistory, pushCommandHistory, type Suggestion } from "./autocomplete";
import { ContextMenu } from "./components/ContextMenu";
import { Icon } from "./components/Icon";
import { isMac } from "./components/WindowControls";
import { callService, eventsOn } from "./lib/wails";
import { getTerminalTheme } from "./themes";
import type { Host, Snippet, Status } from "./types";

const PTY = "github.com/kodahq-cloud/term/internal/pty.Service";

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

interface Props {
  paneId: string;
  host: Host | null;
  themeId: string;
  isPro: boolean;
  snippets: Snippet[];
  visible: boolean;
  focused: boolean;
  onStatus: (paneId: string, s: Status) => void;
  onFocus: () => void;
  register: (paneId: string, send: ((data: string) => void) | null) => void;
}

export default function TerminalPane({ paneId, host, themeId, isPro, snippets, visible, focused, onStatus, onFocus, register }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const disposedRef = useRef(false);
  const isProRef = useRef(isPro);
  const snippetsRef = useRef(snippets);
  const historyRef = useRef<string[]>(loadCommandHistory());
  const inputBufRef = useRef("");
  const suggestionsRef = useRef<Suggestion[]>([]);
  const activeIdxRef = useRef(0);
  const writeRef = useRef<((data: string) => void) | null>(null);
  const [closed, setClosed] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);

  isProRef.current = isPro;
  snippetsRef.current = snippets;

  const setSuggestionState = useCallback((next: Suggestion[], idx = 0) => {
    suggestionsRef.current = next;
    activeIdxRef.current = idx;
    setSuggestions(next);
    setActiveIdx(idx);
  }, []);

  const clearAutocomplete = useCallback(() => {
    inputBufRef.current = "";
    if (suggestionsRef.current.length > 0) setSuggestionState([], 0);
  }, [setSuggestionState]);

  const refreshAutocomplete = useCallback((buf: string) => {
    if (!isProRef.current) {
      if (suggestionsRef.current.length > 0) setSuggestionState([], 0);
      return;
    }
    const next = getSuggestions(buf, historyRef.current, snippetsRef.current);
    setSuggestionState(next, 0);
  }, [setSuggestionState]);

  const acceptSuggestion = useCallback((item?: Suggestion) => {
    const chosen = item ?? suggestionsRef.current[activeIdxRef.current];
    if (!chosen || !writeRef.current) return;
    const typed = inputBufRef.current.trimStart();
    const suffix = chosen.text.toLowerCase().startsWith(typed.toLowerCase())
      ? chosen.text.slice(typed.length)
      : chosen.text;
    if (suffix) {
      writeRef.current(suffix);
      inputBufRef.current = chosen.text;
    }
    setSuggestionState([], 0);
    termRef.current?.focus();
  }, [setSuggestionState]);

  const openSession = useCallback(async (isReconnect: boolean) => {
    const term = termRef.current;
    if (!term || disposedRef.current) return;

    if (isReconnect) {
      setReconnecting(true);
      await callService<void>(`${PTY}.CloseSession`, paneId).catch(() => {});
      if (disposedRef.current) return;
      term.write("\r\n\x1b[33m[reconnecting...]\x1b[0m\r\n");
    }

    setClosed(false);
    onStatus(paneId, "connecting");
    try {
      await callService<void>(
        `${PTY}.OpenSession`,
        paneId,
        host?.host ?? "",
        host?.user ?? "",
        host?.port ?? 0,
        host?.identity ?? "",
        term.cols,
        term.rows,
      );
      if (!disposedRef.current && isReconnect) {
        setReconnecting(false);
        term.focus();
      }
    } catch (err) {
      if (disposedRef.current) return;
      term.write(`\x1b[31m${String(err)}\x1b[0m\r\n`);
      setClosed(true);
      setReconnecting(false);
      onStatus(paneId, "error");
    }
  }, [paneId, host, onStatus]);

  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "Source Code Pro", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 13.5,
      lineHeight: 1.25,
      letterSpacing: 0,
      fontWeight: "400",
      fontWeightBold: "600",
      cursorBlink: true,
      cursorStyle: "block",
      theme: getTerminalTheme(themeId).xterm,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el.current!);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    const unlisten: Array<() => void> = [];
    disposedRef.current = false;
    const write = (data: string) => callService<void>(`${PTY}.WriteSession`, paneId, data).catch(() => {});
    writeRef.current = write;
    register(paneId, write);

    const copySelection = () => {
      const sel = term.getSelection();
      if (!sel) return;
      navigator.clipboard.writeText(sel).catch(() => {});
    };

    const pasteClipboard = () => {
      navigator.clipboard
        .readText()
        .then((text) => {
          if (text) term.paste(text);
        })
        .catch(() => {});
    };

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      const key = e.key.toLowerCase();

      if (isMac) {
        if (e.metaKey && !e.ctrlKey && !e.altKey && key === "c") {
          if (term.hasSelection()) {
            copySelection();
            return false;
          }
          return true;
        }
        if (e.metaKey && !e.ctrlKey && !e.altKey && key === "v") {
          pasteClipboard();
          return false;
        }
        return true;
      }

      // Linux & Windows: Copy = Ctrl+Shift+C (keep Ctrl+C for SIGINT), Paste = Ctrl+V or Ctrl+Shift+V
      if (!isMac && e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && key === "c") {
        copySelection();
        return false;
      }
      if (!isMac && e.ctrlKey && !e.metaKey && !e.altKey && key === "v") {
        pasteClipboard();
        return false;
      }

      // Pro-only command autocomplete navigation
      if (isProRef.current && suggestionsRef.current.length > 0) {
        if (e.key === "Escape") {
          setSuggestionState([], 0);
          return false;
        }
        if (e.key === "ArrowDown") {
          const next = (activeIdxRef.current + 1) % suggestionsRef.current.length;
          activeIdxRef.current = next;
          setActiveIdx(next);
          return false;
        }
        if (e.key === "ArrowUp") {
          const len = suggestionsRef.current.length;
          const next = (activeIdxRef.current - 1 + len) % len;
          activeIdxRef.current = next;
          setActiveIdx(next);
          return false;
        }
        if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          acceptSuggestion();
          return false;
        }
      }
      return true;
    });

    (async () => {
      const u1 = eventsOn<string>(`pty-data-${paneId}`, (payload) => {
        if (disposedRef.current) return;
        if (typeof payload === "string" && payload.length > 0) {
          term.write(decodeBase64(payload));
        }
        setClosed(false);
        setReconnecting(false);
        onStatus(paneId, "connected");
      });
      const u2 = eventsOn(`pty-exit-${paneId}`, () => {
        if (disposedRef.current) return;
        term.write("\r\n\x1b[31m[connection closed]\x1b[0m\r\n");
        setClosed(true);
        setReconnecting(false);
        onStatus(paneId, "error");
      });
      if (disposedRef.current) {
        u1();
        u2();
        return;
      }
      unlisten.push(u1, u2);
      await openSession(false);
    })();

    const d = term.onData((data) => {
      write(data);
      if (!isProRef.current) return;
      if (data === "\r" || data === "\n" || data.includes("\r") || data.includes("\n")) {
        if (inputBufRef.current.trim().length >= 2) {
          historyRef.current = pushCommandHistory(inputBufRef.current);
        }
        clearAutocomplete();
      } else if (data === "\x03" || data === "\x04" || data === "\x15") {
        // Ctrl+C, Ctrl+D, Ctrl+U
        clearAutocomplete();
      } else if (data === "\x7f" || data === "\b") {
        inputBufRef.current = inputBufRef.current.slice(0, -1);
        refreshAutocomplete(inputBufRef.current);
      } else if (data.startsWith("\x1b")) {
        // Ignore cursor left/right escape sequences, hide on others
        if (data === "\x1b[C" || data === "\x1b[D") return;
        setSuggestionState([], 0);
      } else if (/^[\x20-\x7e]+$/.test(data)) {
        inputBufRef.current += data;
        refreshAutocomplete(inputBufRef.current);
      } else {
        clearAutocomplete();
      }
    });
    document.fonts?.ready.then(() => {
      if (disposedRef.current) return;
      try {
        term.clearTextureAtlas();
        fit.fit();
        callService<void>(`${PTY}.ResizeSession`, paneId, term.cols, term.rows).catch(() => {});
      } catch {
        /* hidden */
      }
    });
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        callService<void>(`${PTY}.ResizeSession`, paneId, term.cols, term.rows).catch(() => {});
      } catch {
        /* hidden */
      }
    });
    ro.observe(el.current!);

    return () => {
      disposedRef.current = true;
      ro.disconnect();
      d.dispose();
      unlisten.forEach((u) => u());
      register(paneId, null);
      callService<void>(`${PTY}.CloseSession`, paneId).catch(() => {});
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = getTerminalTheme(themeId).xterm;
    }
  }, [themeId]);

  useEffect(() => {
    if (visible) {
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
        } catch {
          /* ignore */
        }
        if (focused) termRef.current?.focus();
      });
    }
  }, [visible, focused]);

  return (
    <div
      className="term-wrap"
      onMouseDown={onFocus}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setCtxMenu({
          x: e.clientX,
          y: e.clientY,
          text: termRef.current?.getSelection() ?? "",
        });
      }}
    >
      <div
        className="term"
        ref={el}
        style={{ backgroundColor: getTerminalTheme(themeId).xterm.background }}
      />
      {isPro && suggestions.length > 0 && !closed && !reconnecting && (
        <div
          className="term-ac-popup"
          role="listbox"
          aria-label="Command suggestions"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div className="term-ac-head">
            <span>Autocomplete</span>
            <span className="term-ac-hint">Tab accept · ↑↓ select · Esc close</span>
          </div>
          {suggestions.map((item, idx) => (
            <button
              key={`${item.source}-${item.text}`}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              className={`term-ac-item ${idx === activeIdx ? "active" : ""}`}
              onClick={() => acceptSuggestion(item)}
            >
              <span className="term-ac-text mono">{item.text}</span>
              <span className="term-ac-tag">{item.label ?? item.source}</span>
            </button>
          ))}
        </div>
      )}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: "Copy",
              icon: "copy",
              disabled: !ctxMenu.text,
              onClick: () => {
                if (ctxMenu.text) navigator.clipboard.writeText(ctxMenu.text).catch(() => {});
                termRef.current?.focus();
              },
            },
            {
              label: "Paste",
              icon: "upload",
              onClick: () => {
                navigator.clipboard
                  .readText()
                  .then((text) => {
                    if (text) termRef.current?.paste(text);
                  })
                  .catch(() => {});
                termRef.current?.focus();
              },
            },
          ]}
        />
      )}
      {(closed || reconnecting) && (
        <div
          className="term-reconnect-bar"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span>{reconnecting ? "Reconnecting..." : "Connection closed"}</span>
          <button
            type="button"
            className="term-reconnect-btn"
            onClick={() => void openSession(true)}
            disabled={reconnecting}
          >
            <Icon name="refresh" size={13} />
            <span>{reconnecting ? "Refreshing..." : "Refresh connection"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
