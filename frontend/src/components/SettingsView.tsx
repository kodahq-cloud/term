import { useCallback, useEffect, useState } from "react";
import {
  listSessions,
  revokeAllOtherSessions,
  revokeSession,
  type UserSession,
} from "../auth";
import { TERMINAL_THEMES, type TerminalTheme } from "../themes";
import {
  checkForUpdate,
  getAppInfo,
  openDownloadURL,
  type AppInfo,
  type UpdateInfo,
} from "../update";
import { Icon } from "./Icon";

interface Props {
  themeId: string;
  onSelectTheme: (id: string) => void;
  onClose: () => void;
}

type SettingsTab = "themes" | "sessions" | "about";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatVersion(v?: string): string {
  if (!v) return "v0.1.0";
  return v.startsWith("v") ? v : `v${v}`;
}

function ThemeThumb({ theme }: { theme: TerminalTheme }) {
  const [c1, c2, c3] = theme.preview;
  const bg = theme.xterm.background ?? "#141729";
  return (
    <div
      className="theme-thumb"
      style={{
        backgroundColor: bg,
        borderColor: theme.kind === "light" ? "rgba(15, 23, 42, 0.18)" : theme.accent + "66",
      }}
      aria-hidden="true"
    >
      <div className="theme-thumb-row">
        <span style={{ backgroundColor: c2, width: "38%" }} />
        <span style={{ backgroundColor: c1, width: "54%" }} />
      </div>
      <div className="theme-thumb-row">
        <span style={{ backgroundColor: c1, width: "68%" }} />
        <span style={{ backgroundColor: c2, width: "22%" }} />
      </div>
      <div className="theme-thumb-row">
        <span style={{ backgroundColor: c3, width: "16%" }} />
        <span style={{ backgroundColor: c2, width: "30%" }} />
        <span style={{ backgroundColor: c1, width: "20%" }} />
        <span className="theme-thumb-cursor" style={{ backgroundColor: theme.accent }} />
      </div>
    </div>
  );
}

export default function SettingsView({ themeId, onSelectTheme, onClose }: Props) {
  const [tab, setTab] = useState<SettingsTab>("themes");
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateError, setUpdateError] = useState("");
  const [downloading, setDownloading] = useState(false);

  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    setSessionsError("");
    try {
      const list = await listSessions();
      setSessions(Array.isArray(list) ? list : []);
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "sessions") {
      void fetchSessions();
    }
  }, [tab, fetchSessions]);

  const handleRevokeSession = async (sessionID: string) => {
    setRevokingId(sessionID);
    setSessionsError("");
    try {
      await revokeSession(sessionID);
      await fetchSessions();
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : String(err));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAllOther = async () => {
    setRevokingAll(true);
    setSessionsError("");
    try {
      await revokeAllOtherSessions();
      await fetchSessions();
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : String(err));
    } finally {
      setRevokingAll(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (tab !== "about" || appInfo) return;
    getAppInfo()
      .then((info) => setAppInfo(info))
      .catch(() => {
        setAppInfo({
          name: "Koda Term",
          version: "0.1.0",
          product: "term",
          platformOS: "-",
          arch: "-",
          packageType: "-",
        });
      });
  }, [tab, appInfo]);

  const handleCheckUpdate = async () => {
    setChecking(true);
    setUpdateError("");
    try {
      const info = await checkForUpdate();
      setUpdateInfo(info);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    if (!updateInfo?.downloadUrl) return;
    setDownloading(true);
    setUpdateError("");
    try {
      await openDownloadURL(updateInfo.downloadId, updateInfo.downloadUrl);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="overlay settings-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="settings-modal-head">
          <h2>Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="settings-modal-body">
          <aside className="settings-modal-nav">
            <button
              type="button"
              className={`settings-nav-item ${tab === "themes" ? "active" : ""}`}
              onClick={() => setTab("themes")}
            >
              <Icon name="terminal" size={15} />
              <span>Themes</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${tab === "sessions" ? "active" : ""}`}
              onClick={() => setTab("sessions")}
            >
              <Icon name="shield" size={15} />
              <span>Sessions</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${tab === "about" ? "active" : ""}`}
              onClick={() => setTab("about")}
            >
              <Icon name="info" size={15} />
              <span>About</span>
            </button>
          </aside>

          <div className="settings-modal-content">
            {tab === "themes" ? (
              <>
                <div className="settings-section-title">Themes</div>
                <div className="theme-list" role="radiogroup" aria-label="Terminal themes">
                  {TERMINAL_THEMES.map((theme) => {
                    const active = theme.id === themeId;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`theme-item ${active ? "active" : ""}`}
                        onClick={() => onSelectTheme(theme.id)}
                      >
                        <ThemeThumb theme={theme} />
                        <div className="theme-meta">
                          <div
                            className="theme-name"
                            style={active ? { color: theme.accent } : undefined}
                          >
                            {theme.name}
                          </div>
                          <div className="theme-sub">
                            {theme.tag ? (
                              <span style={active ? { color: theme.accent } : undefined}>
                                {theme.tag}
                              </span>
                            ) : (
                              <span>{theme.kind === "dark" ? "Dark" : "Light"}</span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : tab === "sessions" ? (
              <div className="sessions-panel">
                <div className="sessions-head">
                  <div>
                    <div className="settings-section-title" style={{ marginBottom: 4 }}>
                      Active Sessions
                    </div>
                    <div className="sessions-sub">
                      Manage logged in devices. Koda enforces a maximum of 3 concurrent sessions per user.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn sessions-refresh-btn"
                    onClick={() => void fetchSessions()}
                    disabled={loadingSessions}
                  >
                    <Icon name="refresh" size={14} />
                    <span>{loadingSessions ? "Refreshing..." : "Refresh"}</span>
                  </button>
                </div>

                <div className="sessions-overview-card">
                  <div className="sessions-overview-top">
                    <div>
                      <div className="sessions-count-row">
                        <span className="sessions-label">Active Sessions</span>
                        <span className="about-pill">{sessions.length} / 3</span>
                      </div>
                      <div className="sessions-hint">
                        When you sign in on a 4th device, the oldest active session is automatically evicted.
                      </div>
                    </div>
                    {sessions.some((s) => !s.is_current) && (
                      <button
                        type="button"
                        className="btn sessions-danger-btn"
                        onClick={() => void handleRevokeAllOther()}
                        disabled={revokingAll}
                      >
                        <Icon name="logout" size={14} />
                        <span>{revokingAll ? "Signing out..." : "Sign Out All Other Devices"}</span>
                      </button>
                    )}
                  </div>

                  <div className="sessions-slots">
                    {[0, 1, 2].map((slotIdx) => {
                      const slot = sessions[slotIdx];
                      const occupied = Boolean(slot);
                      const current = Boolean(slot?.is_current);
                      return (
                        <div
                          key={slotIdx}
                          className={`sessions-slot ${occupied ? (current ? "current" : "occupied") : ""}`}
                        >
                          <span className={`sessions-dot ${occupied ? (current ? "current" : "occupied") : ""}`} />
                          <div className="sessions-slot-meta">
                            <div className="sessions-slot-name">
                              {occupied ? slot.device_name || `Session ${slotIdx + 1}` : `Slot ${slotIdx + 1} Available`}
                            </div>
                            <div className="sessions-slot-sub">
                              {occupied ? (current ? "Current Session" : "Active Session") : "Unused"}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {sessionsError && (
                  <div className="about-status error">{sessionsError}</div>
                )}

                <div className="sessions-list-title">
                  Connected Devices ({sessions.length})
                </div>

                {loadingSessions && sessions.length === 0 ? (
                  <div className="sessions-empty">Loading active sessions...</div>
                ) : sessions.length === 0 ? (
                  <div className="sessions-empty">No active sessions found.</div>
                ) : (
                  <div className="sessions-list">
                    {sessions.map((sess) => {
                      const busy = revokingId === sess.id;
                      return (
                        <div
                          key={sess.id}
                          className={`sessions-item ${sess.is_current ? "current" : ""}`}
                        >
                          <div className="sessions-item-left">
                            <div className={`sessions-device-icon ${sess.is_current ? "current" : ""}`}>
                              <Icon name="terminal" size={16} />
                            </div>
                            <div className="sessions-item-meta">
                              <div className="sessions-item-title">
                                <span>{sess.device_name || "Desktop Client"}</span>
                                {sess.is_current && (
                                  <span className="sessions-current-badge">Current Device</span>
                                )}
                              </div>
                              <div className="sessions-item-details">
                                {sess.ip_address && <span>{sess.ip_address}</span>}
                                {sess.last_active_at && (
                                  <span>
                                    Last active: {new Date(sess.last_active_at).toLocaleString()}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          {!sess.is_current && (
                            <button
                              type="button"
                              className="btn sessions-danger-btn"
                              onClick={() => void handleRevokeSession(sess.id)}
                              disabled={busy}
                            >
                              <Icon name="logout" size={14} />
                              <span>{busy ? "Signing out..." : "Sign Out"}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="about-panel">
                <div className="settings-section-title">About Koda Term</div>

                <div className="about-card">
                  <div className="about-header">
                    <img src="/icon.png" alt="Koda Term" className="about-logo" />
                    <div className="about-meta">
                      <div className="about-name">{appInfo?.name ?? "Koda Term"}</div>
                      <div className="about-desc">Fast, minimal SSH terminal client</div>
                      <div className="about-badges">
                        <span className="about-pill">
                          {formatVersion(appInfo?.version)}
                        </span>
                        {appInfo && appInfo.platformOS !== "-" && (
                          <span className="about-pill muted">
                            {appInfo.platformOS} · {appInfo.arch} ({appInfo.packageType})
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="about-actions">
                    <button
                      type="button"
                      className="btn btn-primary about-check-btn"
                      onClick={() => void handleCheckUpdate()}
                      disabled={checking}
                    >
                      <Icon name="refresh" size={14} />
                      <span>{checking ? "Checking..." : "Check for Updates"}</span>
                    </button>
                  </div>
                </div>

                {updateError && (
                  <div className="about-status error">{updateError}</div>
                )}

                {updateInfo && !updateInfo.hasUpdate && (
                  <div className="about-status success">
                    You are on the latest version ({formatVersion(updateInfo.currentVersion)}).
                  </div>
                )}

                {updateInfo && updateInfo.hasUpdate && (
                  <div className="about-update-card">
                    <div className="about-update-head">
                      <div>
                        <div className="about-update-title">
                          Update available: {formatVersion(updateInfo.latestVersion)}
                        </div>
                        {updateInfo.releaseTitle && (
                          <div className="about-update-sub">{updateInfo.releaseTitle}</div>
                        )}
                      </div>
                      {updateInfo.assetSize > 0 && (
                        <span className="about-pill muted">
                          {formatBytes(updateInfo.assetSize)}
                        </span>
                      )}
                    </div>

                    {updateInfo.releaseNotes && (
                      <pre className="about-changelog">{updateInfo.releaseNotes}</pre>
                    )}

                    <div className="about-update-foot">
                      <span className="about-published">
                        {updateInfo.publishedAt ? `Released: ${updateInfo.publishedAt}` : ""}
                      </span>
                      {updateInfo.downloadUrl && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void handleDownload()}
                          disabled={downloading}
                        >
                          {downloading ? "Opening..." : "Download Update"}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
