import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { callService, eventsOn } from "./lib/wails";
import { getTerminalTheme } from "./themes";
import type { Host, Status } from "./types";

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
  visible: boolean;
  focused: boolean;
  onStatus: (paneId: string, s: Status) => void;
  onFocus: () => void;
  register: (paneId: string, send: ((data: string) => void) | null) => void;
}

export default function TerminalPane({ paneId, host, themeId, visible, focused, onStatus, onFocus, register }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);

  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"Source Code Pro", "JetBrains Mono", "Fira Code", monospace',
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
    let disposed = false;
    const write = (data: string) => callService<void>(`${PTY}.WriteSession`, paneId, data).catch(() => {});
    register(paneId, write);

    (async () => {
      onStatus(paneId, "connecting");
      const u1 = eventsOn<string>(`pty-data-${paneId}`, (payload) => {
        if (disposed) return;
        if (typeof payload === "string" && payload.length > 0) {
          term.write(decodeBase64(payload));
        }
        onStatus(paneId, "connected");
      });
      const u2 = eventsOn(`pty-exit-${paneId}`, () => {
        if (disposed) return;
        term.write("\r\n\x1b[31m[connection closed]\x1b[0m\r\n");
        onStatus(paneId, "error");
      });
      if (disposed) {
        u1();
        u2();
        return;
      }
      unlisten.push(u1, u2);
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
      } catch (err) {
        term.write(`\x1b[31m${String(err)}\x1b[0m\r\n`);
        onStatus(paneId, "error");
      }
    })();

    const d = term.onData(write);
    document.fonts?.ready.then(() => {
      if (disposed) return;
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
      disposed = true;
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
      className="term"
      ref={el}
      onMouseDown={onFocus}
      style={{ backgroundColor: getTerminalTheme(themeId).xterm.background }}
    />
  );
}
