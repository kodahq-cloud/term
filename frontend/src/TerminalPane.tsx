import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { extractPathQuery, getSuggestions, loadCommandHistory, pushCommandHistory, type Suggestion } from "./autocomplete";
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

function TerminalPane({ paneId, host, themeId, isPro, snippets, visible, focused, onStatus, onFocus, register }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const disposedRef = useRef(false);
  const isProRef = useRef(isPro);
  const snippetsRef = useRef(snippets);
  const visibleRef = useRef(visible);
  const focusedRef = useRef(focused);
  const lastTabAtRef = useRef(0);
  const historyRef = useRef<string[]>(loadCommandHistory());
  const inputBufRef = useRef("");
  const suggestionsRef = useRef<Suggestion[]>([]);
  const activeIdxRef = useRef(0);
  const pathTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathReqRef = useRef(0);
  const writeRef = useRef<((data: string) => void) | null>(null);
  const statusRef = useRef<Status>("idle");
  const lastSizeRef = useRef<{ cols: number; rows: number }>({ cols: 0, rows: 0 });
  const [closed, setClosed] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [acPos, setAcPos] = useState<{ left: number; top: number; above: boolean } | null>(null);
  const [acQuery, setAcQuery] = useState("");

  isProRef.current = isPro;
  snippetsRef.current = snippets;
  visibleRef.current = visible;
  focusedRef.current = focused;

  const isInTuiApp = useCallback((term: Terminal) => {
    return (
      term.buffer.active.type === "alternate" ||
      term.modes.mouseTrackingMode !== "none"
    );
  }, []);

  const isPasswordPrompt = useCallback((term: Terminal) => {
    const buf = term.buffer.active;
    const line = buf.getLine(buf.cursorY + buf.viewportY)?.translateToString(true) ?? "";
    return /(?:^|\s)(?:password|passphrase)(?:\s+for\s+[^:]+)?:\s*$/i.test(line);
  }, []);

  const computePopupPos = useCallback((term: Terminal, prefixLen: number) => {
    const wrap = el.current?.parentElement;
    const screen = el.current?.querySelector(".xterm-screen") as HTMLElement | null;
    if (!wrap || !screen || term.cols <= 0 || term.rows <= 0) return null;

    const wrapRect = wrap.getBoundingClientRect();
    const screenRect = screen.getBoundingClientRect();
    const cellW = screenRect.width / term.cols;
    const cellH = screenRect.height / term.rows;
    if (!cellW || !cellH) return null;

    const buf = term.buffer.active;
    const startCol = Math.max(0, buf.cursorX - prefixLen);
    const rawLeft = screenRect.left - wrapRect.left + startCol * cellW;
    const cursorTop = screenRect.top - wrapRect.top + buf.cursorY * cellH;
    const cursorBottom = cursorTop + cellH;

    const popupWidth = Math.min(380, Math.max(220, wrapRect.width - 24));
    const maxLeft = Math.max(8, wrapRect.width - popupWidth - 8);
    const left = Math.min(Math.max(8, rawLeft), maxLeft);

    const spaceBelow = wrapRect.height - cursorBottom;
    const above = spaceBelow < 180 && cursorTop > spaceBelow;
    const top = above ? cursorTop - 4 : cursorBottom + 4;

    return { left, top, above };
  }, []);

  const setSuggestionState = useCallback((next: Suggestion[], idx = 0, query = "") => {
    suggestionsRef.current = next;
    activeIdxRef.current = idx;
    setSuggestions(next);
    setActiveIdx(idx);
    setAcQuery(query);
    if (next.length > 0 && termRef.current) {
      setAcPos(computePopupPos(termRef.current, query.length));
    } else {
      setAcPos(null);
    }
  }, [computePopupPos]);

  const cancelPendingPath = useCallback(() => {
    pathReqRef.current += 1;
    if (pathTimerRef.current) {
      clearTimeout(pathTimerRef.current);
      pathTimerRef.current = null;
    }
  }, []);

  const clearAutocomplete = useCallback(() => {
    cancelPendingPath();
    inputBufRef.current = "";
    if (suggestionsRef.current.length > 0) setSuggestionState([], 0, "");
  }, [cancelPendingPath, setSuggestionState]);

  const refreshAutocomplete = useCallback((buf: string) => {
    const term = termRef.current;
    if (!isProRef.current || !term || isInTuiApp(term) || isPasswordPrompt(term)) {
      cancelPendingPath();
      if (suggestionsRef.current.length > 0) setSuggestionState([], 0, "");
      return;
    }
    const trimmed = buf.trimStart();
    if (!trimmed) {
      cancelPendingPath();
      if (suggestionsRef.current.length > 0) setSuggestionState([], 0, "");
      return;
    }

    const pathQ = extractPathQuery(buf);
    if (pathQ) {
      cancelPendingPath();
      const reqId = pathReqRef.current;
      pathTimerRef.current = setTimeout(() => {
        pathTimerRef.current = null;
        callService<string[]>(`${PTY}.CompletePath`, paneId, pathQ.prefix, pathQ.onlyDirs)
          .then((items) => {
            if (disposedRef.current || pathReqRef.current !== reqId) return;
            const liveTerm = termRef.current;
            if (!liveTerm || isInTuiApp(liveTerm) || isPasswordPrompt(liveTerm)) return;
            const list = (items ?? []).slice(0, 8).map((p): Suggestion => ({
              text: p,
              source: "path",
              label: p.endsWith("/") ? "dir" : "file",
            }));
            setSuggestionState(list, 0, pathQ.prefix);
          })
          .catch(() => {
            if (pathReqRef.current === reqId) setSuggestionState([], 0, "");
          });
      }, 120);
      return;
    }

    cancelPendingPath();
    const next = getSuggestions(trimmed, historyRef.current, snippetsRef.current, 6);
    setSuggestionState(next, 0, trimmed);
  }, [cancelPendingPath, isInTuiApp, isPasswordPrompt, paneId, setSuggestionState]);

  const acceptSuggestion = useCallback((item?: Suggestion) => {
    const chosen = item ?? suggestionsRef.current[activeIdxRef.current];
    if (!chosen || !writeRef.current) return;
    if (chosen.source === "path") {
      const pathQ = extractPathQuery(inputBufRef.current);
      const typedPath = pathQ?.prefix ?? "";
      const suffix = chosen.text.startsWith(typedPath) ? chosen.text.slice(typedPath.length) : chosen.text;
      if (suffix) {
        writeRef.current(suffix);
        inputBufRef.current += suffix;
      }
      if (chosen.text.endsWith("/")) {
        refreshAutocomplete(inputBufRef.current);
      } else {
        setSuggestionState([], 0, "");
      }
      requestAnimationFrame(() => termRef.current?.focus());
      return;
    }
    const typed = inputBufRef.current.trimStart();
    const suffix = chosen.text.toLowerCase().startsWith(typed.toLowerCase())
      ? chosen.text.slice(typed.length)
      : chosen.text;
    if (suffix) {
      writeRef.current(suffix);
      inputBufRef.current = chosen.text;
    }
    setSuggestionState([], 0, "");
    requestAnimationFrame(() => termRef.current?.focus());
  }, [refreshAutocomplete, setSuggestionState]);

  const openSession = useCallback(async (isReconnect: boolean) => {
    const term = termRef.current;
    if (!term || disposedRef.current) return;

    if (isReconnect) {
      setReconnecting(true);
      await callService<void>(`${PTY}.CloseSession`, paneId).catch(() => {});
      if (disposedRef.current) return;
      term.write("\r\n\x1b[33m[reconnecting...]\x1b[0m\r\n");
    }

    statusRef.current = "connecting";
    setClosed(false);
    onStatus(paneId, "connecting");
    try {
      if (host?.id) {
        await callService<void>(
          `${PTY}.OpenHostSession`,
          paneId,
          host.id,
          term.cols,
          term.rows,
        );
      } else {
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
      }
      if (!disposedRef.current && isReconnect) {
        setReconnecting(false);
        term.focus();
      }
    } catch (err) {
      if (disposedRef.current) return;
      term.write(`\x1b[31m${String(err)}\x1b[0m\r\n`);
      setClosed(true);
      statusRef.current = "error";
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
      overviewRuler: { width: 6 },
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

      // Autocomplete keys (Tab / ArrowUp / ArrowDown / Escape) are handled in capture phase on wrapEl.
      return true;
    });

    (async () => {
      const u1 = eventsOn<string>(`pty-data-${paneId}`, (payload) => {
        if (disposedRef.current) return;
        if (typeof payload === "string" && payload.length > 0) {
          term.write(decodeBase64(payload));
        }
        if (statusRef.current !== "connected") {
          statusRef.current = "connected";
          setClosed(false);
          setReconnecting(false);
          onStatus(paneId, "connected");
        }
      });
      const u2 = eventsOn(`pty-exit-${paneId}`, () => {
        if (disposedRef.current) return;
        term.write("\r\n\x1b[31m[connection closed]\x1b[0m\r\n");
        statusRef.current = "error";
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

    const bufSub = term.buffer.onBufferChange(() => {
      clearAutocomplete();
    });

    const wrapEl = el.current!.parentElement;
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (!visibleRef.current || isInTuiApp(term)) return;
      const active = document.activeElement;
      const inTerm =
        (wrapEl && wrapEl.contains(e.target as Node)) ||
        active === term.textarea ||
        (wrapEl && active && wrapEl.contains(active));
      if (!inTerm && !focusedRef.current) return;
      if (!inTerm) {
        // Don't hijack typing in modals/inputs outside the terminal.
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) {
          return;
        }
        return;
      }

      // Always keep Tab inside the terminal (never let WebView2 move focus away).
      if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        lastTabAtRef.current = Date.now();
        if (isProRef.current && suggestionsRef.current.length > 0) {
          acceptSuggestion();
        } else {
          cancelPendingPath();
          writeRef.current?.("\t");
        }
        termRef.current?.focus();
        requestAnimationFrame(() => termRef.current?.focus());
        setTimeout(() => termRef.current?.focus(), 0);
        return;
      }

      if (!isProRef.current || suggestionsRef.current.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        const next = (activeIdxRef.current + 1) % suggestionsRef.current.length;
        activeIdxRef.current = next;
        setActiveIdx(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const len = suggestionsRef.current.length;
        const next = (activeIdxRef.current - 1 + len) % len;
        activeIdxRef.current = next;
        setActiveIdx(next);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSuggestionState([], 0, "");
        termRef.current?.focus();
      }
    };
    const onTextareaBlur = (e: FocusEvent) => {
      if (Date.now() - lastTabAtRef.current > 300) return;
      const next = e.relatedTarget;
      if (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement || next instanceof HTMLSelectElement) {
        return;
      }
      setTimeout(() => {
        if (!disposedRef.current && visibleRef.current) termRef.current?.focus();
      }, 0);
    };
    document.addEventListener("keydown", onKeyDownCapture, true);
    term.textarea?.addEventListener("blur", onTextareaBlur);

    const d = term.onData((data) => {
      write(data);
      if (!isProRef.current) return;
      if (isInTuiApp(term) || isPasswordPrompt(term)) {
        clearAutocomplete();
        return;
      }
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
        setSuggestionState([], 0, "");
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
    let resizeRaf: number | null = null;
    const ro = new ResizeObserver(() => {
      if (!visibleRef.current || disposedRef.current) return;
      if (resizeRaf !== null) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        if (!visibleRef.current || disposedRef.current) return;
        try {
          fit.fit();
          if (term.cols !== lastSizeRef.current.cols || term.rows !== lastSizeRef.current.rows) {
            lastSizeRef.current = { cols: term.cols, rows: term.rows };
            callService<void>(`${PTY}.ResizeSession`, paneId, term.cols, term.rows).catch(() => {});
          }
        } catch {
          /* hidden */
        }
      });
    });
    ro.observe(el.current!);

    return () => {
      disposedRef.current = true;
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      cancelPendingPath();
      document.removeEventListener("keydown", onKeyDownCapture, true);
      term.textarea?.removeEventListener("blur", onTextareaBlur);
      ro.disconnect();
      bufSub.dispose();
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
      className="absolute inset-0 bg-background"
      style={{ backgroundColor: getTerminalTheme(themeId).xterm.background }}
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
        className="absolute inset-x-0 top-0 bottom-12 pt-2 pl-2.5 bg-background select-text"
        ref={el}
        style={{ backgroundColor: getTerminalTheme(themeId).xterm.background }}
      />
      {isPro && suggestions.length > 0 && acPos && !closed && !reconnecting && (
        <div
          className={`absolute z-18 min-w-55 max-w-[min(380px,calc(100%-16px))] p-1 rounded-lg border border-border-strong bg-surface/92 backdrop-blur-md shadow-2xl overflow-hidden pointer-events-auto ${
            acPos.above ? "-translate-y-full" : ""
          }`}
          role="listbox"
          aria-label="Command suggestions"
          style={{ left: `${acPos.left}px`, top: `${acPos.top}px` }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {suggestions.map((item, idx) => {
            const matchLen = item.text.toLowerCase().startsWith(acQuery.toLowerCase()) ? acQuery.length : 0;
            const matched = item.text.slice(0, matchLen);
            const rest = item.text.slice(matchLen);
            const shortSrc =
              item.source === "history"
                ? "hist"
                : item.source === "snippet"
                  ? "snip"
                  : item.source === "path"
                    ? (item.text.endsWith("/") ? "dir" : "file")
                    : "cmd";
            const isActive = idx === activeIdx;
            return (
              <button
                key={`${item.source}-${item.text}`}
                type="button"
                tabIndex={-1}
                role="option"
                aria-selected={isActive}
                className={`w-full flex items-center justify-between gap-2.5 py-1.25 px-2 border-0 rounded-[5px] text-foreground text-xs leading-snug text-left cursor-pointer ${
                  isActive ? "bg-primary/14" : "bg-transparent hover:bg-hover/60"
                }`}
                onClick={() => acceptSuggestion(item)}
              >
                <span className="truncate font-mono">
                  {matched && <span className={isActive ? "text-primary font-semibold" : "text-foreground font-semibold"}>{matched}</span>}
                  <span className={isActive ? "text-foreground/90" : "text-muted-foreground"}>{rest}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  <span className="text-2xs lowercase tracking-[0.02em] text-muted-foreground/75 max-w-27.5 truncate">{item.label ?? shortSrc}</span>
                  {isActive && <span className="text-2xs text-primary/90">⇥</span>}
                </span>
              </button>
            );
          })}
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
          className="absolute bottom-4.5 left-1/2 -translate-x-1/2 z-15 inline-flex items-center gap-2.5 py-2 pl-3.5 pr-3 rounded-[10px] border border-destructive/35 bg-surface/92 backdrop-blur-sm shadow-2xl text-destructive text-xs whitespace-nowrap"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span>{reconnecting ? "Reconnecting..." : "Connection closed"}</span>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 py-1.25 px-2.5 rounded-[7px] border border-white/16 bg-primary text-primary-foreground text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-60 disabled:cursor-default"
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

export default memo(TerminalPane);
