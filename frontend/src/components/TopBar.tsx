import { useEffect, useRef, useState } from "react";
import appIcon from "../assets/icon.png";
import type { Session } from "../types";
import { Icon } from "./Icon";
import { controlsOnLeft, dragStyle, isMac, noDragStyle, TrafficLights, useWindowControls, WinControls } from "./WindowControls";

interface Props {
  session: Session | null;
  onSearch: () => void;
  onLogout: () => void;
}

export default function TopBar({ session, onSearch, onLogout }: Props) {
  const ctl = useWindowControls();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [menu]);

  return (
    <header
      className={`topbar ${controlsOnLeft ? "" : "win"}`}
      style={dragStyle}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) ctl.toggleMaximize();
      }}
    >
      <div className="topbar-side left" style={dragStyle}>
        {controlsOnLeft && <TrafficLights {...ctl} />}
        <div className="brand">
          <img src={appIcon} alt="Koda Term" />
          <span>
            Koda <b>Term</b>
          </span>
        </div>
      </div>

      <div className="topbar-center" style={dragStyle}>
        {session && (
          <button
            className="icon-btn"
            style={noDragStyle}
            onClick={onSearch}
            title={`Snippets (${isMac ? "Cmd+P" : "Ctrl+P"})`}
            aria-label="Search snippets"
          >
            <Icon name="search" size={18} />
          </button>
        )}
      </div>

      <div className="topbar-side right" style={dragStyle}>
        {session && (
          <>
            <span className="pill online"><span className="dot connected" /> Online</span>
            <div className="user-menu" ref={ref} style={noDragStyle}>
              <button className="avatar" onClick={() => setMenu((m) => !m)} aria-label="Account menu">
                {(session.user.name || "?").charAt(0).toUpperCase()}
              </button>
              {menu && (
                <div className="dropdown">
                  <div className="dropdown-head">
                    <div className="strong">{session.user.name}</div>
                    <div className="muted mono">{session.user.email}</div>
                  </div>
                  <button onClick={onLogout}>
                    <Icon name="logout" /> Log out
                  </button>
                </div>
              )}
            </div>
          </>
        )}
        {!controlsOnLeft && <WinControls {...ctl} />}
      </div>
    </header>
  );
}
