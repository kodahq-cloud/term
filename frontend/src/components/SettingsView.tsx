import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  changePassword,
  linkOAuthIdentity,
  listLinkedIdentities,
  listSessions,
  requestChangeEmail,
  revokeAllOtherSessions,
  revokeSession,
  setPassword,
  unlinkOAuthIdentity,
  updateProfile,
  verifyChangeEmail,
  type OAuthIdentity,
  type UserSession,
} from "../auth";
import { isProActive } from "../sync";
import { SUPPORTED_LANGUAGES, useI18n, type Language } from "../i18n";
import { TERMINAL_THEMES, type TerminalTheme } from "../themes";
import type { User } from "../types";
import {
  checkForUpdate,
  getAppInfo,
  getCheckUpdatesOnStartup,
  getCheckUpdatesPeriodically,
  openDownloadURL,
  setCheckUpdatesOnStartup,
  setCheckUpdatesPeriodically,
  type AppInfo,
  type UpdateInfo,
} from "../update";
import { Icon } from "./Icon";

interface Props {
  user: User;
  themeId: string;
  onSelectTheme: (id: string) => void;
  onUserUpdated: (user: User) => void;
  onUpgradeToPro?: () => void;
  onClose: () => void;
}

type SettingsTab = "themes" | "sessions" | "users" | "about";

interface StatusMessage {
  type: "success" | "error";
  text: string;
}

function parseSubscriptionEnd(value?: string): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function isUserExpired(user: User): boolean {
  const plan = (user.plan ?? "").trim().toLowerCase();
  if (plan !== "pro" && plan !== "team" && plan !== "enterprise") return false;
  const endMs = parseSubscriptionEnd(user.subscription_end_at);
  return endMs !== null && endMs <= Date.now();
}

function getSubscriptionDaysRemaining(user: User): number | null {
  const endMs = parseSubscriptionEnd(user.subscription_end_at);
  if (endMs === null) return null;
  const diff = endMs - Date.now();
  if (diff <= 0) return 0;
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function GoogleLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
    </svg>
  );
}

function GitHubLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fillRule="evenodd" clipRule="evenodd" d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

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

export default function SettingsView({
  user,
  themeId,
  onSelectTheme,
  onUserUpdated,
  onUpgradeToPro,
  onClose,
}: Props) {
  const { language, setLanguage, t } = useI18n();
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

  const [checkStartup, setCheckStartup] = useState<boolean>(() => getCheckUpdatesOnStartup());
  const [checkPeriodic, setCheckPeriodic] = useState<boolean>(() => getCheckUpdatesPeriodically());

  // User profile state
  const [name, setName] = useState(user.name ?? "");
  const [isSavingName, setIsSavingName] = useState(false);
  const [nameMessage, setNameMessage] = useState<StatusMessage | null>(null);

  // Email change state
  const [isEditingEmail, setIsEditingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingEmail, setIsVerifyingEmail] = useState(false);
  const [emailMessage, setEmailMessage] = useState<StatusMessage | null>(null);

  // Password change state
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showOldPass, setShowOldPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<StatusMessage | null>(null);

  // Connected login methods state
  const [identities, setIdentities] = useState<OAuthIdentity[]>([]);
  const [hasPassword, setHasPassword] = useState(true);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [linkBusy, setLinkBusy] = useState<string | null>(null);
  const [linkMessage, setLinkMessage] = useState<StatusMessage | null>(null);
  const [showSetPassword, setShowSetPassword] = useState(false);
  const [setPwdValue, setSetPwdValue] = useState("");
  const [settingPwd, setSettingPwd] = useState(false);

  useEffect(() => {
    setName(user.name ?? "");
  }, [user.name]);

  const proActive = isProActive(user);
  const proExpired = isUserExpired(user);
  const daysRemaining = getSubscriptionDaysRemaining(user);
  const subscriptionEndMs = parseSubscriptionEnd(user.subscription_end_at);
  const formattedSubscriptionEnd = subscriptionEndMs !== null
    ? new Date(subscriptionEndMs).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  const fetchIdentities = useCallback(async () => {
    setLoadingLinks(true);
    try {
      const res = await listLinkedIdentities();
      setIdentities(Array.isArray(res?.identities) ? res.identities : []);
      setHasPassword(Boolean(res?.has_password));
    } catch {
      // Ignore silently if offline
    } finally {
      setLoadingLinks(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "users") {
      void fetchIdentities();
    }
  }, [tab, fetchIdentities]);

  const handleSelectLanguage = async (nextLang: Language) => {
    setLanguage(nextLang);
    try {
      const updated = await updateProfile(
        name.trim() || user.name || "",
        user.timezone || "UTC",
        nextLang,
        user.theme || "",
      );
      onUserUpdated(updated);
    } catch {
      // Ignore silently if offline; local language preference is already applied
    }
  };

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setIsSavingName(true);
    setNameMessage(null);
    try {
      const updated = await updateProfile(
        trimmed,
        user.timezone || "UTC",
        language,
        user.theme || "",
      );
      onUserUpdated(updated);
      setNameMessage({ type: "success", text: t("settings.users.nameUpdated") });
    } catch (err) {
      setNameMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsSavingName(false);
    }
  };

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newEmail.trim();
    if (!trimmed) return;
    setIsSendingOtp(true);
    setEmailMessage(null);
    try {
      await requestChangeEmail(trimmed);
      setOtpSent(true);
      setEmailMessage({
        type: "success",
        text: t("settings.users.otpSentMsg", { email: trimmed }),
      });
    } catch (err) {
      setEmailMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim() || !otpCode.trim()) return;
    setIsVerifyingEmail(true);
    setEmailMessage(null);
    try {
      const updated = await verifyChangeEmail(newEmail.trim(), otpCode.trim());
      onUserUpdated(updated);
      setEmailMessage({
        type: "success",
        text: t("settings.users.emailUpdated"),
      });
      setIsEditingEmail(false);
      setOtpSent(false);
      setNewEmail("");
      setOtpCode("");
    } catch (err) {
      setEmailMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsVerifyingEmail(false);
    }
  };

  const handleUpdatePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!oldPassword || !newPassword || !confirmPassword) {
      setPasswordMessage({ type: "error", text: t("settings.users.allPasswordRequired") });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage({ type: "error", text: t("settings.users.passwordMismatch") });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordMessage({ type: "error", text: t("settings.users.passwordTooShort") });
      return;
    }
    setIsUpdatingPassword(true);
    setPasswordMessage(null);
    try {
      await changePassword(oldPassword, newPassword);
      setPasswordMessage({ type: "success", text: t("settings.users.passwordUpdated") });
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setPasswordMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleSetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (setPwdValue.length < 6) {
      setLinkMessage({ type: "error", text: t("settings.users.passwordTooShort") });
      return;
    }
    setSettingPwd(true);
    setLinkMessage(null);
    try {
      await setPassword(setPwdValue);
      setHasPassword(true);
      setShowSetPassword(false);
      setSetPwdValue("");
      setLinkMessage({
        type: "success",
        text: t("settings.users.passwordSetSuccess"),
      });
    } catch (err) {
      setLinkMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSettingPwd(false);
    }
  };

  const handleLinkOAuth = async (provider: "google" | "github") => {
    setLinkBusy(provider);
    setLinkMessage(null);
    try {
      await linkOAuthIdentity(provider);
      await fetchIdentities();
    } catch (err) {
      setLinkMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLinkBusy(null);
    }
  };

  const handleUnlinkOAuth = async (provider: "google" | "github") => {
    setLinkBusy(provider);
    setLinkMessage(null);
    try {
      await unlinkOAuthIdentity(provider);
      await fetchIdentities();
    } catch (err) {
      setLinkMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLinkBusy(null);
    }
  };

  const googleIdentity = identities.find((i) => i.provider === "google");
  const githubIdentity = identities.find((i) => i.provider === "github");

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
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label={t("settings.title")}>
        <div className="settings-modal-head">
          <h2>{t("settings.title")}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t("settings.close")}>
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
              <span>{t("settings.tab.appearance")}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${tab === "sessions" ? "active" : ""}`}
              onClick={() => setTab("sessions")}
            >
              <Icon name="shield" size={15} />
              <span>{t("settings.tab.sessions")}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${tab === "users" ? "active" : ""}`}
              onClick={() => setTab("users")}
            >
              <Icon name="user" size={15} />
              <span>{t("settings.tab.users")}</span>
            </button>
            <button
              type="button"
              className={`settings-nav-item ${tab === "about" ? "active" : ""}`}
              onClick={() => setTab("about")}
            >
              <Icon name="info" size={15} />
              <span>{t("settings.tab.about")}</span>
            </button>
          </aside>

          <div className="settings-modal-content">
            {tab === "themes" ? (
              <div className="appearance-panel">
                <div className="user-card settings-lang-card">
                  <div className="settings-lang-row">
                    <div>
                      <div className="user-card-title">{t("settings.language.title")}</div>
                      <div className="user-card-sub">{t("settings.language.sub")}</div>
                    </div>
                    <div className="settings-lang-pills" role="radiogroup" aria-label={t("settings.language.title")}>
                      {SUPPORTED_LANGUAGES.map((opt) => (
                        <button
                          key={opt.code}
                          type="button"
                          role="radio"
                          aria-checked={language === opt.code}
                          className={`settings-lang-btn ${language === opt.code ? "active" : ""}`}
                          onClick={() => void handleSelectLanguage(opt.code)}
                        >
                          <span className="settings-lang-code">{opt.code.toUpperCase()}</span>
                          <span>{opt.nativeName}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="settings-section-title">{t("settings.themes.title")}</div>
                  <div className="theme-list" role="radiogroup" aria-label={t("settings.themes.aria")}>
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
                                <span>
                                  {theme.kind === "dark" ? t("settings.themes.dark") : t("settings.themes.light")}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : tab === "sessions" ? (
              <div className="sessions-panel">
                <div className="sessions-head">
                  <div>
                    <div className="settings-section-title" style={{ marginBottom: 4 }}>
                      {t("settings.sessions.title")}
                    </div>
                    <div className="sessions-sub">
                      {t("settings.sessions.sub")}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn sessions-refresh-btn"
                    onClick={() => void fetchSessions()}
                    disabled={loadingSessions}
                  >
                    <Icon name="refresh" size={14} />
                    <span>{loadingSessions ? t("common.refreshing") : t("common.refresh")}</span>
                  </button>
                </div>

                <div className="sessions-overview-card">
                  <div className="sessions-overview-top">
                    <div>
                      <div className="sessions-count-row">
                        <span className="sessions-label">{t("settings.sessions.title")}</span>
                        <span className="about-pill">{sessions.length} / 3</span>
                      </div>
                      <div className="sessions-hint">
                        {t("settings.sessions.hint")}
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
                        <span>{revokingAll ? t("settings.sessions.signingOut") : t("settings.sessions.signOutAll")}</span>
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
                              {occupied
                                ? slot.device_name || `${t("settings.tab.sessions")} ${slotIdx + 1}`
                                : t("settings.sessions.slotAvailable", { n: slotIdx + 1 })}
                            </div>
                            <div className="sessions-slot-sub">
                              {occupied
                                ? current
                                  ? t("settings.sessions.currentSession")
                                  : t("settings.sessions.activeSession")
                                : t("settings.sessions.unused")}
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
                  {t("settings.sessions.connectedDevices", { count: sessions.length })}
                </div>

                {loadingSessions && sessions.length === 0 ? (
                  <div className="sessions-empty">{t("settings.sessions.loading")}</div>
                ) : sessions.length === 0 ? (
                  <div className="sessions-empty">{t("settings.sessions.empty")}</div>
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
                                <span>{sess.device_name || t("settings.sessions.desktopClient")}</span>
                                {sess.is_current && (
                                  <span className="sessions-current-badge">{t("settings.sessions.currentDevice")}</span>
                                )}
                              </div>
                              <div className="sessions-item-details">
                                {sess.ip_address && <span>{sess.ip_address}</span>}
                                {sess.last_active_at && (
                                  <span>
                                    {t("settings.sessions.lastActive", {
                                      time: new Date(sess.last_active_at).toLocaleString(),
                                    })}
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
                              <span>{busy ? t("settings.sessions.signingOut") : t("settings.sessions.signOut")}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : tab === "users" ? (
              <div className="user-panel">
                <div>
                  <div className="settings-section-title" style={{ marginBottom: 4 }}>
                    {t("settings.users.title")}
                  </div>
                  <div className="sessions-sub">
                    {t("settings.users.sub")}
                  </div>
                </div>

                {/* Subscription Plan */}
                <div className="user-card user-plan-card">
                  <div className="user-plan-info">
                    <div className="user-card-title-row">
                      <span className="user-card-title">{t("settings.users.planTitle")}</span>
                      {proActive ? (
                        <span className="user-badge pro">{t("settings.users.planPro")}</span>
                      ) : proExpired ? (
                        <span className="user-badge expired">{t("settings.users.planProExpired")}</span>
                      ) : (
                        <span className="user-badge free">{t("settings.users.planFree")}</span>
                      )}
                    </div>
                    <div className="user-card-sub">
                      {proActive ? (
                        formattedSubscriptionEnd ? (
                          <>
                            {t("settings.users.validUntil")} <strong>{formattedSubscriptionEnd}</strong>
                            {daysRemaining !== null && (
                              <span>
                                {" "}({daysRemaining === 1
                                  ? t("settings.users.dayLeft")
                                  : t("settings.users.daysLeft", { days: daysRemaining })})
                              </span>
                            )}
                          </>
                        ) : (
                          t("settings.users.proActiveDesc")
                        )
                      ) : proExpired ? (
                        formattedSubscriptionEnd ? (
                          <>
                            {t("settings.users.expiredOn")}{" "}
                            <strong className="user-text-error">{formattedSubscriptionEnd}</strong>.{" "}
                            {t("settings.users.renewToRestore")}
                          </>
                        ) : (
                          t("settings.users.proExpiredDesc")
                        )
                      ) : (
                        t("settings.users.freePlanDesc")
                      )}
                    </div>
                  </div>
                  {onUpgradeToPro && (
                    <button
                      type="button"
                      className={`btn ${proExpired ? "sessions-danger-btn" : "btn-primary"} user-plan-btn`}
                      onClick={() => {
                        onClose();
                        onUpgradeToPro();
                      }}
                    >
                      <Icon name="award" size={14} />
                      <span>
                        {proActive
                          ? t("settings.users.extendPro")
                          : proExpired
                            ? t("settings.users.renewPro")
                            : t("settings.users.upgradeToPro")}
                      </span>
                    </button>
                  )}
                </div>

                {/* Display Name */}
                <div className="user-card">
                  <div>
                    <div className="user-card-title">{t("settings.users.displayName")}</div>
                    <div className="user-card-sub">
                      {t("settings.users.displayNameSub")}
                    </div>
                  </div>
                  {nameMessage && (
                    <div className={`about-status ${nameMessage.type}`}>{nameMessage.text}</div>
                  )}
                  <form onSubmit={(e) => void handleSaveName(e)} className="user-inline-form">
                    <input
                      type="text"
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t("settings.users.displayNamePlaceholder")}
                    />
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={isSavingName || !name.trim() || name.trim() === user.name}
                    >
                      {isSavingName ? t("common.saving") : t("settings.users.saveName")}
                    </button>
                  </form>
                </div>

                {/* Email Address with OTP Change Workflow */}
                <div className="user-card">
                  <div className="user-card-head">
                    <div>
                      <div className="user-card-title">{t("settings.users.emailTitle")}</div>
                      <div className="user-card-sub">
                        {t("settings.users.emailSub")}
                      </div>
                    </div>
                    {user.email_verified ? (
                      <span className="user-badge pro">{t("settings.users.verified")}</span>
                    ) : (
                      <span className="user-badge warn">{t("settings.users.unverified")}</span>
                    )}
                  </div>
                  {emailMessage && (
                    <div className={`about-status ${emailMessage.type}`}>{emailMessage.text}</div>
                  )}
                  <div className="user-inline-form">
                    <input
                      type="email"
                      className="input user-input-disabled"
                      disabled
                      value={user.email}
                    />
                    {!isEditingEmail && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setIsEditingEmail(true);
                          setEmailMessage(null);
                        }}
                      >
                        {t("settings.users.changeEmail")}
                      </button>
                    )}
                  </div>

                  {isEditingEmail && !otpSent && (
                    <form onSubmit={(e) => void handleRequestOtp(e)} className="user-subform">
                      <div className="user-subform-head">
                        <label className="user-field-label">{t("settings.users.enterNewEmail")}</label>
                        <button
                          type="button"
                          className="user-link-btn"
                          onClick={() => {
                            setIsEditingEmail(false);
                            setNewEmail("");
                            setEmailMessage(null);
                          }}
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                      <div className="user-inline-form">
                        <input
                          type="email"
                          required
                          className="input"
                          value={newEmail}
                          onChange={(e) => setNewEmail(e.target.value)}
                          placeholder="new.email@example.com"
                        />
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={isSendingOtp || !newEmail.trim()}
                        >
                          {isSendingOtp ? t("settings.users.sendingCode") : t("settings.users.sendOtp")}
                        </button>
                      </div>
                    </form>
                  )}

                  {isEditingEmail && otpSent && (
                    <form onSubmit={(e) => void handleVerifyEmail(e)} className="user-subform">
                      <div className="user-subform-head">
                        <label className="user-field-label">
                          {t("settings.users.enterOtpLabel")} <strong>{newEmail}</strong>
                        </label>
                        <button
                          type="button"
                          className="user-link-btn"
                          onClick={() => {
                            setOtpSent(false);
                            setOtpCode("");
                            setEmailMessage(null);
                          }}
                        >
                          {t("settings.users.changeEmailAddr")}
                        </button>
                      </div>
                      <div className="user-inline-form">
                        <input
                          type="text"
                          required
                          maxLength={6}
                          className="input user-otp-input"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                          placeholder="123456"
                        />
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={isVerifyingEmail || otpCode.length !== 6}
                        >
                          {isVerifyingEmail ? t("auth.verifying") : t("settings.users.verifyUpdateEmail")}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Change Password */}
                <div className="user-card">
                  <div>
                    <div className="user-card-title">{t("settings.users.changePassword")}</div>
                    <div className="user-card-sub">
                      {t("settings.users.changePasswordSub")}
                    </div>
                  </div>
                  {passwordMessage && (
                    <div className={`about-status ${passwordMessage.type}`}>{passwordMessage.text}</div>
                  )}
                  <form onSubmit={(e) => void handleUpdatePassword(e)} className="user-pass-form">
                    <div className="user-field">
                      <label className="user-field-label">{t("settings.users.currentPassword")}</label>
                      <div className="user-pass-wrap">
                        <input
                          type={showOldPass ? "text" : "password"}
                          required
                          className="input"
                          value={oldPassword}
                          onChange={(e) => setOldPassword(e.target.value)}
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          className="user-pass-toggle"
                          onClick={() => setShowOldPass((v) => !v)}
                          aria-label={showOldPass ? t("settings.users.hidePassword") : t("settings.users.showPassword")}
                        >
                          <Icon name={showOldPass ? "eyeOff" : "eye"} size={15} />
                        </button>
                      </div>
                    </div>

                    <div className="user-pass-grid">
                      <div className="user-field">
                        <label className="user-field-label">{t("settings.users.newPassword")}</label>
                        <div className="user-pass-wrap">
                          <input
                            type={showNewPass ? "text" : "password"}
                            required
                            className="input"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            className="user-pass-toggle"
                            onClick={() => setShowNewPass((v) => !v)}
                            aria-label={showNewPass ? t("settings.users.hidePassword") : t("settings.users.showPassword")}
                          >
                            <Icon name={showNewPass ? "eyeOff" : "eye"} size={15} />
                          </button>
                        </div>
                      </div>

                      <div className="user-field">
                        <label className="user-field-label">{t("settings.users.confirmNewPassword")}</label>
                        <div className="user-pass-wrap">
                          <input
                            type={showConfirmPass ? "text" : "password"}
                            required
                            className="input"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            className="user-pass-toggle"
                            onClick={() => setShowConfirmPass((v) => !v)}
                            aria-label={showConfirmPass ? t("settings.users.hidePassword") : t("settings.users.showPassword")}
                          >
                            <Icon name={showConfirmPass ? "eyeOff" : "eye"} size={15} />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="user-form-actions">
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={isUpdatingPassword || !oldPassword || !newPassword || !confirmPassword}
                      >
                        {isUpdatingPassword ? t("settings.users.updatingPassword") : t("settings.users.updatePassword")}
                      </button>
                    </div>
                  </form>
                </div>

                {/* Connected Login Methods */}
                <div className="user-card">
                  <div className="user-card-head">
                    <div>
                      <div className="user-card-title">{t("settings.users.connectedMethods")}</div>
                      <div className="user-card-sub">
                        {t("settings.users.connectedMethodsSub")}
                      </div>
                    </div>
                    {loadingLinks && <span className="user-card-sub">{t("common.loading")}</span>}
                  </div>
                  {linkMessage && (
                    <div className={`about-status ${linkMessage.type}`}>{linkMessage.text}</div>
                  )}
                  <div className="user-methods-list">
                    <div className="user-method-row">
                      <div>
                        <div className="user-method-name">{t("settings.users.emailPassword")}</div>
                        <div className="user-card-sub">
                          {hasPassword ? t("settings.users.passwordActive") : t("settings.users.noPasswordSet")}
                        </div>
                      </div>
                      {hasPassword ? (
                        <span className="user-badge pro">{t("settings.users.connected")}</span>
                      ) : (
                        <button
                          type="button"
                          className="btn"
                          onClick={() => setShowSetPassword((v) => !v)}
                        >
                          {t("settings.users.setPassword")}
                        </button>
                      )}
                    </div>

                    {showSetPassword && !hasPassword && (
                      <form onSubmit={(e) => void handleSetPassword(e)} className="user-inline-form">
                        <input
                          type="password"
                          className="input"
                          value={setPwdValue}
                          onChange={(e) => setSetPwdValue(e.target.value)}
                          placeholder={t("settings.users.newPasswordMin")}
                        />
                        <button type="submit" className="btn btn-primary" disabled={settingPwd}>
                          {settingPwd ? t("common.saving") : t("common.save")}
                        </button>
                      </form>
                    )}

                    <div className="user-method-row">
                      <div className="user-method-left">
                        <div className="user-oauth-icon">
                          <GoogleLogo size={16} />
                        </div>
                        <div>
                          <div className="user-method-name">Google</div>
                          <div className="user-card-sub">
                            {googleIdentity
                              ? googleIdentity.provider_email || t("settings.users.connected")
                              : t("settings.users.notConnected")}
                          </div>
                        </div>
                      </div>
                      {googleIdentity ? (
                        <button
                          type="button"
                          className="btn"
                          disabled={linkBusy !== null}
                          onClick={() => void handleUnlinkOAuth("google")}
                        >
                          {linkBusy === "google" ? "..." : t("common.disconnect")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={linkBusy !== null}
                          onClick={() => void handleLinkOAuth("google")}
                        >
                          {linkBusy === "google" ? t("common.connecting") : t("settings.users.connectGoogle")}
                        </button>
                      )}
                    </div>

                    <div className="user-method-row">
                      <div className="user-method-left">
                        <div className="user-oauth-icon">
                          <GitHubLogo size={16} />
                        </div>
                        <div>
                          <div className="user-method-name">GitHub</div>
                          <div className="user-card-sub">
                            {githubIdentity
                              ? githubIdentity.provider_username ||
                                githubIdentity.provider_email ||
                                t("settings.users.connected")
                              : t("settings.users.notConnected")}
                          </div>
                        </div>
                      </div>
                      {githubIdentity ? (
                        <button
                          type="button"
                          className="btn"
                          disabled={linkBusy !== null}
                          onClick={() => void handleUnlinkOAuth("github")}
                        >
                          {linkBusy === "github" ? "..." : t("common.disconnect")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={linkBusy !== null}
                          onClick={() => void handleLinkOAuth("github")}
                        >
                          {linkBusy === "github" ? t("common.connecting") : t("settings.users.connectGithub")}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="about-panel">
                <div className="settings-section-title">{t("settings.about.title")}</div>

                <div className="about-card">
                  <div className="about-header">
                    <img src="/icon.png" alt="Koda Term" className="about-logo" />
                    <div className="about-meta">
                      <div className="about-name">{appInfo?.name ?? "Koda Term"}</div>
                      <div className="about-desc">{t("settings.about.desc")}</div>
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
                      <span>{checking ? t("settings.about.checking") : t("settings.about.checkUpdates")}</span>
                    </button>
                  </div>
                </div>

                {updateError && (
                  <div className="about-status error">{updateError}</div>
                )}

                {updateInfo && !updateInfo.hasUpdate && (
                  <div className="about-status success">
                    {t("settings.about.upToDate", { version: formatVersion(updateInfo.currentVersion) })}
                  </div>
                )}

                {updateInfo && updateInfo.hasUpdate && (
                  <div className="about-update-card">
                    <div className="about-update-head">
                      <div>
                        <div className="about-update-title">
                          {t("settings.about.updateAvailable", { version: formatVersion(updateInfo.latestVersion) })}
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
                        {updateInfo.publishedAt
                          ? t("settings.about.released", { date: updateInfo.publishedAt })
                          : ""}
                      </span>
                      {updateInfo.downloadUrl && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void handleDownload()}
                          disabled={downloading}
                        >
                          {downloading ? t("settings.about.opening") : t("settings.about.downloadUpdate")}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="about-divider" />

                <div className="about-pref-card">
                  <div>
                    <div className="about-pref-title">{t("settings.about.startupTitle")}</div>
                    <div className="about-pref-desc">{t("settings.about.startupDesc")}</div>
                  </div>
                  <button
                    type="button"
                    className={`about-toggle-btn ${checkStartup ? "enabled" : ""}`}
                    onClick={() => {
                      const next = !checkStartup;
                      setCheckStartup(next);
                      setCheckUpdatesOnStartup(next);
                    }}
                  >
                    {checkStartup ? t("settings.about.enabled") : t("settings.about.disabled")}
                  </button>
                </div>

                <div className="about-pref-card">
                  <div>
                    <div className="about-pref-title">{t("settings.about.periodicTitle")}</div>
                    <div className="about-pref-desc">{t("settings.about.periodicDesc")}</div>
                  </div>
                  <button
                    type="button"
                    className={`about-toggle-btn ${checkPeriodic ? "enabled" : ""}`}
                    onClick={() => {
                      const next = !checkPeriodic;
                      setCheckPeriodic(next);
                      setCheckUpdatesPeriodically(next);
                    }}
                  >
                    {checkPeriodic ? t("settings.about.enabled") : t("settings.about.disabled")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
