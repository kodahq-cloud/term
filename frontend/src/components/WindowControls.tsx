import type { CSSProperties } from "react";
import { useEffect, useState } from "react";
import { System, Window } from "@wailsio/runtime";

export const dragStyle = { "--wails-draggable": "drag" } as CSSProperties;
export const noDragStyle = { "--wails-draggable": "no-drag" } as CSSProperties;

export const isMobile = (() => {
  try {
    if (System?.IsMobile?.() || System?.IsAndroid?.() || System?.IsIOS?.()) return true;
    if (System?.IsMac?.() || System?.IsLinux?.() || System?.IsWindows?.()) return false;
  } catch {
    // fallback to navigator
  }
  const ua = `${navigator.userAgent} ${navigator.platform}`;
  return /Android|iPhone|iPad|iPod/i.test(ua);
})();

export const isMac = (() => {
  if (isMobile) return false;
  try {
    if (System?.IsMac?.()) return true;
    if (System?.IsLinux?.() || System?.IsWindows?.()) return false;
  } catch {
    // fallback to navigator
  }
  const ua = `${navigator.userAgent} ${navigator.platform}`;
  return /Mac/i.test(ua);
})();

export const controlsOnLeft = (() => {
  if (isMobile) return false;
  try {
    if (System?.IsMac?.() || System?.IsLinux?.()) return true;
    if (System?.IsWindows?.()) return false;
  } catch {
    // fallback to navigator
  }
  const ua = `${navigator.userAgent} ${navigator.platform}`;
  return !/Win/i.test(ua);
})();

export function useWindowControls() {
  const [maximised, setMaximised] = useState(false);

  useEffect(() => {
    let mounted = true;
    const sync = () => {
      try {
        const res = Window?.IsMaximised?.();
        if (res && typeof res.then === "function") {
          res.then((val) => {
            if (mounted) setMaximised(Boolean(val));
          }).catch(() => {});
        }
      } catch {
        // ignore in non-wails environments
      }
    };
    sync();
    window.addEventListener("resize", sync);
    return () => {
      mounted = false;
      window.removeEventListener("resize", sync);
    };
  }, []);

  return {
    maximised,
    minimize: () => {
      Window?.Minimise?.().catch(() => {});
    },
    toggleMaximize: () => {
      Window?.ToggleMaximise?.()
        .then(() => Window?.IsMaximised?.())
        .then((val) => setMaximised(Boolean(val)))
        .catch(() => {});
    },
    close: () => {
      Window?.Close?.().catch(() => {});
    },
  };
}

interface Ctl {
  maximised: boolean;
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
}

/** macOS / Linux style */
export function TrafficLights({ minimize, toggleMaximize, close, maximised }: Ctl) {
  return (
    <div className="flex gap-2 items-center pr-1" style={noDragStyle}>
      <button className="size-3 rounded-full border-0 p-0 bg-window-close hover:brightness-90" onClick={close} title="Close" aria-label="Close window" />
      <button className="size-3 rounded-full border-0 p-0 bg-window-min hover:brightness-90" onClick={minimize} title="Minimize" aria-label="Minimize window" />
      <button
        className="size-3 rounded-full border-0 p-0 bg-window-max hover:brightness-90"
        onClick={toggleMaximize}
        title={maximised ? "Restore" : "Maximize"}
        aria-label="Maximize window"
      />
    </div>
  );
}

/** Windows style */
export function WinControls({ minimize, toggleMaximize, close, maximised }: Ctl) {
  return (
    <div className="flex h-full border-l border-border" style={noDragStyle}>
      <button className="w-11 bg-transparent border-0 text-muted-foreground flex items-center justify-center hover:bg-white/7 hover:text-foreground" onClick={minimize} title="Minimize" aria-label="Minimize window">
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M2 6h8" /></svg>
      </button>
      <button className="w-11 bg-transparent border-0 text-muted-foreground flex items-center justify-center hover:bg-white/7 hover:text-foreground" onClick={toggleMaximize} title={maximised ? "Restore" : "Maximize"} aria-label="Maximize window">
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.2">
          {maximised ? <path d="M3.5 3.5V2h6.5v6.5H8.5 M2 3.5h6.5V10H2z" /> : <rect x="2" y="2" width="8" height="8" />}
        </svg>
      </button>
      <button className="w-11 bg-transparent border-0 text-muted-foreground flex items-center justify-center hover:bg-destructive hover:text-white" onClick={close} title="Close" aria-label="Close window">
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg>
      </button>
    </div>
  );
}
