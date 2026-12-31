import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  changePassword,
  linkOAuthIdentity,
  listLinkedIdentities,
  listSessions,
  requestChangeEmail,
  revokeAllOtherSessions,
  revokeSession,
  rotateRecoveryCode,
  setPassword,
  unlinkOAuthIdentity,
  updateProfile,
  verifyChangeEmail,
  viewRecoveryCode,
  viewRecoveryCodeViaOAuth,
  type OAuthIdentity,
  type UserSession,
} from "../auth";
import { Dialogs } from "@wailsio/runtime";
import {
  insertFolder,
  insertHost,
  insertKeychainItem,
  insertPortForward,
  insertSnippet,
  listFolders,
  listHosts,
  listKeychainItems,
  listPortForwards,
  listSnippets,
  readImportFile,
  updateFolder,
  updateHost,
  updateKeychainItem,
  updatePortForward,
  updateSnippet,
  writeExportFile,
} from "../db";
import { isProActive } from "../sync";
import { SUPPORTED_LANGUAGES, useI18n, type Language } from "../i18n";
import { TERMINAL_THEMES, type TerminalTheme } from "../themes";
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "../../../../core/ui";
import { applyKodaTheme, getStoredKodaTheme, type KodaThemeId } from "../../../../core/ui/theme";
import { ThemePicker } from "../../../../core/ui/ThemePicker";
import type { User, Workspace } from "../types";
import {
  applyUpdate,
  checkForUpdate,
  downloadAndStage,
  getAppInfo,
  getCheckUpdatesOnStartup,
  getCheckUpdatesPeriodically,
  onUpdateProgress,
  setCheckUpdatesOnStartup,
  setCheckUpdatesPeriodically,
  type AppInfo,
  type UpdateInfo,
  type UpdateProgress,
} from "../update";
import { Icon } from "./Icon";

interface Props {
  user: User;
  themeId: string;
  workspaceId: string;
  workspaces: Workspace[];
  onSelectTheme: (id: string) => void;
  onUserUpdated: (user: User) => void;
  onUpgradeToPro?: () => void;
  onClose: () => void;
}

type SettingsTab = "themes" | "sessions" | "users" | "export" | "about";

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
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
    </svg>
  );
}

function GitHubLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="shrink-0">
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
      className="w-19.5 h-12.5 rounded-lg border-[1.5px] py-2.25 px-1.75 flex flex-col justify-between shrink-0 box-border"
      style={{
        backgroundColor: bg,
        borderColor: theme.kind === "light" ? "rgba(15, 23, 42, 0.18)" : theme.accent + "66",
      }}
      aria-hidden="true"
    >
      <div className="flex items-center gap-1">
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c2, width: "38%" }} />
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c1, width: "54%" }} />
      </div>
      <div className="flex items-center gap-1">
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c1, width: "68%" }} />
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c2, width: "22%" }} />
      </div>
      <div className="flex items-center gap-1">
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c3, width: "16%" }} />
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c2, width: "30%" }} />
        <span className="h-1.25 rounded-full block" style={{ backgroundColor: c1, width: "20%" }} />
        <span className="w-0.75 h-1.75 rounded-[1px] block" style={{ backgroundColor: theme.accent }} />
      </div>
    </div>
  );
}

export default function SettingsView({
  user,
  themeId,
  workspaceId,
  workspaces,
  onSelectTheme,
  onUserUpdated,
  onUpgradeToPro,
  onClose,
}: Props) {
  const { language, setLanguage, t } = useI18n();
  const [tab, setTab] = useState<SettingsTab>("themes");
  const [kodaThemeId, setKodaThemeId] = useState<KodaThemeId>(getStoredKodaTheme());
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [readyToInstall, setReadyToInstall] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [stagedPath, setStagedPath] = useState<string | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress>({
    status: "idle",
    downloaded: 0,
    total: 0,
    percent: 0,
  });

  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [pendingSessionConfirm, setPendingSessionConfirm] = useState<{
    type: "single" | "all";
    sessionId?: string;
  } | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const showToast = useCallback((type: "success" | "error", message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3000);
  }, []);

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

  // Recovery code (E2EE key) state
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [recoveryMode, setRecoveryMode] = useState<"idle" | "verify" | "rotate">("idle");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [showRecoveryPass, setShowRecoveryPass] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState<StatusMessage | null>(null);
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const [recoveryDownloading, setRecoveryDownloading] = useState(false);
  const [recoveryDownloaded, setRecoveryDownloaded] = useState(false);

  const handleDownloadRecoveryCode = async () => {
    if (!recoveryCode || recoveryDownloading) return;
    setRecoveryDownloading(true);
    const content =
      `Koda Term Recovery Code\n` +
      `Account: ${user?.email || ""}\n` +
      `Recovery Code: ${recoveryCode}\n\n` +
      `Keep this code in a safe place. It is required to unlock your encrypted workspaces on a new device.\n`;
    try {
      const targetPath = await Dialogs.SaveFile({
        Title: "Save Recovery Code",
        Filename: "koda_recovery_code.txt",
        CanCreateDirectories: true,
        Filters: [{ DisplayName: "Text Files (*.txt)", Pattern: "*.txt" }],
      });
      if (!targetPath) return;
      await writeExportFile(targetPath, content);
      setRecoveryDownloaded(true);
      window.setTimeout(() => setRecoveryDownloaded(false), 2000);
    } catch (err) {
      setRecoveryMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save recovery code file",
      });
    } finally {
      setRecoveryDownloading(false);
    }
  };

  // Export state
  const [exportScope, setExportScope] = useState<"current" | "all">("current");
  const [exportHosts, setExportHosts] = useState(true);
  const [exportIdentities, setExportIdentities] = useState(true);
  const [exportKeys, setExportKeys] = useState(true);
  const [exportPortForwards, setExportPortForwards] = useState(true);
  const [exportSnippets, setExportSnippets] = useState(true);
  const [exportIncludeSecrets, setExportIncludeSecrets] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMessage, setExportMessage] = useState<StatusMessage | null>(null);
  const [exportCounts, setExportCounts] = useState({ hosts: 0, identities: 0, keys: 0, portForwards: 0, snippets: 0 });
  const [exportRefreshTick, setExportRefreshTick] = useState(0);

  // Import state
  const [importFileName, setImportFileName] = useState("");
  const [importData, setImportData] = useState<{
    folders: Record<string, unknown>[];
    hosts: Record<string, unknown>[];
    identities: Record<string, unknown>[];
    keys: Record<string, unknown>[];
    portForwards: Record<string, unknown>[];
    snippets: Record<string, unknown>[];
  } | null>(null);
  const [importHosts, setImportHosts] = useState(true);
  const [importIdentities, setImportIdentities] = useState(true);
  const [importKeys, setImportKeys] = useState(true);
  const [importPortForwards, setImportPortForwards] = useState(true);
  const [importSnippets, setImportSnippets] = useState(true);
  const [importMode, setImportMode] = useState<"skip" | "overwrite" | "duplicate">("overwrite");
  const [importBusy, setImportBusy] = useState(false);
  const [importMessage, setImportMessage] = useState<StatusMessage | null>(null);

  const activeWorkspaceName = workspaces.find((w) => w.id === workspaceId)?.name || workspaceId;

  const buildExportPayload = useCallback(async () => {
    const targets = exportScope === "all"
      ? workspaces
      : workspaces.filter((w) => w.id === workspaceId);
    const wsIds = targets.length > 0 ? targets : [{ id: workspaceId, name: activeWorkspaceName }];

    const hostOut: Record<string, unknown>[] = [];
    const identityOut: Record<string, unknown>[] = [];
    const keyOut: Record<string, unknown>[] = [];
    const portForwardOut: Record<string, unknown>[] = [];
    const folderOut: Record<string, unknown>[] = [];
    const snippetOut: Record<string, unknown>[] = [];

    for (const ws of wsIds) {
      const [folders, hosts, kc, pfs] = await Promise.all([
        listFolders(ws.id),
        listHosts(ws.id),
        listKeychainItems(ws.id),
        listPortForwards(ws.id),
      ]);
      if (exportHosts) {
        folders.forEach((f) => {
          folderOut.push({
            id: f.id,
            workspaceId: ws.id,
            workspaceName: ws.name,
            parentId: f.parentId,
            name: f.name,
          });
        });
        hosts.forEach((h) => {
          hostOut.push({
            id: h.id,
            workspaceId: ws.id,
            workspaceName: ws.name,
            folderId: h.folderId,
            name: h.name,
            host: h.host,
            user: h.user,
            port: h.port,
            authType: h.authType,
            identity: h.identity,
            keychainId: h.keychainId,
            ...(exportIncludeSecrets
              ? {
                  password: h.password || undefined,
                  privateKey: h.privateKey || undefined,
                  passphrase: h.passphrase || undefined,
                }
              : {}),
          });
        });
      }
      if (exportIdentities) {
        kc.filter((i) => i.kind === "credentials").forEach((i) => {
          identityOut.push({
            id: i.id,
            workspaceId: ws.id,
            workspaceName: ws.name,
            name: i.name,
            username: i.username,
            linkedKeyId: i.linkedKeyId,
            ...(exportIncludeSecrets ? { password: i.password || undefined } : {}),
          });
        });
      }
      if (exportKeys) {
        kc.filter((i) => i.kind === "private_key").forEach((i) => {
          keyOut.push({
            id: i.id,
            workspaceId: ws.id,
            workspaceName: ws.name,
            name: i.name,
            keyType: i.keyType,
            publicKey: i.publicKey,
            ...(exportIncludeSecrets
              ? {
                  privateKey: i.privateKey || undefined,
                  passphrase: i.passphrase || undefined,
                }
              : {}),
          });
        });
      }
      if (exportPortForwards) {
        pfs.forEach((pf) => {
          portForwardOut.push({
            id: pf.id,
            workspaceId: ws.id,
            workspaceName: ws.name,
            name: pf.name,
            kind: pf.kind,
            hostId: pf.hostId,
            bindAddress: pf.bindAddress,
            localPort: pf.localPort,
            remoteHost: pf.remoteHost,
            remotePort: pf.remotePort,
          });
        });
      }
    }

    if (exportSnippets) {
      const snList = await listSnippets();
      snList.forEach((sn) => {
        snippetOut.push({
          id: sn.id,
          label: sn.label,
          cmd: sn.cmd,
        });
      });
    }

    return {
      payload: {
        version: 1,
        app: "koda-term",
        exportedAt: new Date().toISOString(),
        includesSecrets: exportIncludeSecrets,
        scope: exportScope,
        ...(exportHosts ? { folders: folderOut, hosts: hostOut } : {}),
        ...(exportIdentities ? { identities: identityOut } : {}),
        ...(exportKeys ? { keys: keyOut } : {}),
        ...(exportPortForwards ? { portForwards: portForwardOut } : {}),
        ...(exportSnippets ? { snippets: snippetOut } : {}),
      },
      counts: {
        hosts: hostOut.length,
        identities: identityOut.length,
        keys: keyOut.length,
        portForwards: portForwardOut.length,
        snippets: snippetOut.length,
      },
    };
  }, [activeWorkspaceName, exportHosts, exportIdentities, exportIncludeSecrets, exportKeys, exportPortForwards, exportScope, exportSnippets, workspaceId, workspaces]);

  useEffect(() => {
    if (tab !== "export") return;
    let cancelled = false;
    (async () => {
      const targets = exportScope === "all" ? workspaces : workspaces.filter((w) => w.id === workspaceId);
      const wsIds = targets.length > 0 ? targets : [{ id: workspaceId, name: activeWorkspaceName }];
      let hostsTotal = 0;
      let idsTotal = 0;
      let keysTotal = 0;
      let pfTotal = 0;
      for (const ws of wsIds) {
        const [hs, kc, pfs] = await Promise.all([listHosts(ws.id), listKeychainItems(ws.id), listPortForwards(ws.id)]);
        hostsTotal += hs.length;
        idsTotal += kc.filter((i) => i.kind === "credentials").length;
        keysTotal += kc.filter((i) => i.kind === "private_key").length;
        pfTotal += pfs.length;
      }
      const snList = await listSnippets();
      if (!cancelled) {
        setExportCounts({ hosts: hostsTotal, identities: idsTotal, keys: keysTotal, portForwards: pfTotal, snippets: snList.length });
      }
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tab, exportScope, workspaceId, workspaces, activeWorkspaceName, exportRefreshTick]);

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
    if (sessions.length === 0 && !loadingSessions) {
      void fetchSessions();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tab === "sessions") {
      void fetchSessions();
    }
  }, [tab, fetchSessions]);

  const handleRevokeSession = (sessionID: string) => {
    setPendingSessionConfirm({ type: "single", sessionId: sessionID });
  };

  const handleRevokeAllOther = () => {
    setPendingSessionConfirm({ type: "all" });
  };

  const handleConfirmSessionSignOut = async () => {
    const action = pendingSessionConfirm;
    if (!action) return;

    if (action.type === "single" && action.sessionId) {
      setRevokingId(action.sessionId);
      setSessionsError("");
      try {
        await revokeSession(action.sessionId);
        await fetchSessions();
        showToast("success", "Session signed out.");
        setPendingSessionConfirm(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setSessionsError(msg);
        showToast("error", msg || "Failed to sign out session.");
      } finally {
        setRevokingId(null);
      }
      return;
    }

    setRevokingAll(true);
    setSessionsError("");
    try {
      await revokeAllOtherSessions();
      await fetchSessions();
      showToast("success", "Signed out all other devices.");
      setPendingSessionConfirm(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSessionsError(msg);
      showToast("error", msg || "Failed to sign out other devices.");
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

  // Auto-check update once when Settings opens (matches koda-db)
  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    checkForUpdate()
      .then((info) => {
        if (!cancelled) {
          setUpdateInfo(info);
          setLastCheckedAt(new Date().toLocaleTimeString());
        }
      })
      .catch(() => {
        // silent auto-check
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsub = onUpdateProgress((p) => {
      if (!p) return;
      setUpdateProgress(p);
      if (p.status === "completed") {
        setDownloading(false);
        setReadyToInstall(true);
      } else if (p.status === "error") {
        setDownloading(false);
        setInstalling(false);
        setReadyToInstall(false);
        setUpdateError(p.error || "Failed to download update");
      }
    });
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, []);

  const handleCheckUpdate = async () => {
    setChecking(true);
    setUpdateError("");
    try {
      const info = await checkForUpdate();
      setUpdateInfo(info);
      setLastCheckedAt(new Date().toLocaleTimeString());
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    if (!updateInfo?.downloadUrl) return;
    setDownloading(true);
    setReadyToInstall(false);
    setUpdateError("");
    try {
      const destPath = await downloadAndStage(updateInfo);
      setStagedPath(destPath);
      setDownloading(false);
      setReadyToInstall(true);
    } catch (err) {
      setDownloading(false);
      setUpdateError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyUpdate = async () => {
    setInstalling(true);
    setUpdateError("");
    try {
      await applyUpdate(stagedPath || "");
    } catch (err) {
      setInstalling(false);
      setUpdateError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs select-none p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        className="w-[90vw] h-[90vh] max-w-[90vw] max-h-[90vh] rounded-xl bg-surface border border-border shadow-2xl overflow-hidden flex flex-col text-foreground"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="flex min-h-13 items-center justify-between border-b border-border px-5 bg-background shrink-0"
        >
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-primary/15 border border-primary/30 text-primary flex items-center justify-center">
              <Icon name="settings" size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground m-0 flex items-center gap-2">
                {t("settings.title")}
              </h2>
              <p className="text-label text-muted-foreground hidden sm:block m-0">
                Configure theme appearance, sessions, account, backup, and updates
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="hidden sm:inline-block rounded bg-elevated px-1.5 py-0.5 text-2xs text-muted-foreground font-mono border border-border-strong">
              ESC
            </kbd>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("settings.close")}
              className="p-1.5 rounded-lg border-0 bg-transparent text-muted-foreground hover:text-white hover:bg-hover transition-colors cursor-pointer flex items-center justify-center"
            >
              <Icon name="x" size={16} />
            </button>
          </div>
        </div>

        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          <aside className="w-full md:w-48 border-b md:border-b-0 md:border-r border-border bg-background p-2 md:p-2.5 flex flex-row md:flex-col gap-1 overflow-x-auto md:overflow-y-auto shrink-0">
            <button
              type="button"
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border-0 text-xs font-medium transition-colors text-left cursor-pointer shrink-0 ${
                tab === "themes"
                  ? "bg-primary text-white shadow-xs"
                  : "bg-transparent text-muted-foreground hover:text-foreground hover:bg-elevated"
              }`}
              onClick={() => setTab("themes")}
            >
              <Icon name="palette" size={16} />
              <span>{t("settings.tab.appearance")}</span>
            </button>
            <button
              type="button"
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border-0 text-xs font-medium transition-colors text-left cursor-pointer shrink-0 ${
                tab === "sessions"
                  ? "bg-primary text-white shadow-xs"
                  : "bg-transparent text-muted-foreground hover:text-foreground hover:bg-elevated"
              }`}
              onClick={() => setTab("sessions")}
            >
              <span className="flex items-center gap-2.5">
                <Icon name="devices" size={16} />
                <span>{t("settings.tab.sessions")}</span>
              </span>
              {sessions.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-2xs font-mono font-semibold border ${
                    tab === "sessions"
                      ? "bg-white/20 border-white/30 text-white"
                      : "bg-primary-hover/15 border-primary/30 text-primary-hover"
                  }`}
                >
                  {sessions.length}/3
                </span>
              )}
            </button>
            <button
              type="button"
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border-0 text-xs font-medium transition-colors text-left cursor-pointer shrink-0 ${
                tab === "users"
                  ? "bg-primary text-white shadow-xs"
                  : "bg-transparent text-muted-foreground hover:text-foreground hover:bg-elevated"
              }`}
              onClick={() => setTab("users")}
            >
              <Icon name="user" size={16} />
              <span>{t("settings.tab.users")}</span>
            </button>
            <button
              type="button"
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border-0 text-xs font-medium transition-colors text-left cursor-pointer shrink-0 ${
                tab === "export"
                  ? "bg-primary text-white shadow-xs"
                  : "bg-transparent text-muted-foreground hover:text-foreground hover:bg-elevated"
              }`}
              onClick={() => setTab("export")}
            >
              <Icon name="package" size={16} />
              <span>{t("settings.tab.export")}</span>
            </button>
            <button
              type="button"
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border-0 text-xs font-medium transition-colors text-left cursor-pointer shrink-0 ${
                tab === "about"
                  ? "bg-primary text-white shadow-xs"
                  : "bg-transparent text-muted-foreground hover:text-foreground hover:bg-elevated"
              }`}
              onClick={() => setTab("about")}
            >
              <span className="flex items-center gap-2.5">
                <Icon name="info" size={16} />
                <span>Version</span>
              </span>
              {updateInfo?.hasUpdate && (
                <span
                  className={`flex items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-semibold border ${
                    tab === "about"
                      ? "bg-white/20 border-white/35 text-white"
                      : "bg-success/15 border-success/40 text-success"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full animate-pulse ${
                      tab === "about" ? "bg-white" : "bg-success"
                    }`}
                  />
                  <span>New</span>
                </span>
              )}
            </button>
          </aside>

          <div className="flex-1 overflow-y-auto p-6 md:p-8 bg-surface">
            {tab !== "about" && updateInfo?.hasUpdate && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-success/10 border border-success/30 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon name="sparkles" size={16} className="text-success" />
                  <div className="min-w-0">
                    <p className="m-0 text-xs font-semibold text-success truncate">
                      Update Available: {formatVersion(updateInfo.latestVersion)}
                    </p>
                    <p className="m-0 text-2xs text-muted-foreground truncate">
                      Current version {formatVersion(appInfo?.version || updateInfo.currentVersion)} • New release is ready to download and install
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab("about")}
                  className="px-2.5 py-1 rounded-md border border-success/30 bg-surface hover:bg-hover text-success text-label font-medium cursor-pointer shrink-0"
                >
                  View Details
                </button>
              </div>
            )}
            {tab === "themes" ? (
              <div className="flex flex-col gap-4.5 space-y-4">
                <div className="bg-background border border-border rounded-xl p-4 space-y-3">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-foreground">
                      Koda Color Themes
                    </div>
                    <div className="text-label text-muted-foreground mt-0.5">
                      Shared across Koda API, Koda DB, and Koda Term (6 dark, 4 light).
                    </div>
                  </div>
                  <ThemePicker
                    value={kodaThemeId}
                    onChange={(id: KodaThemeId) => {
                      setKodaThemeId(id);
                      applyKodaTheme(id);
                    }}
                  />
                </div>
                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-center justify-between gap-3.5 flex-wrap">
                    <div>
                      <div className="text-xs font-semibold text-foreground">{t("settings.language.title")}</div>
                      <div className="text-label text-muted-foreground">{t("settings.language.sub")}</div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap" role="radiogroup" aria-label={t("settings.language.title")}>
                      {SUPPORTED_LANGUAGES.map((opt) => (
                        <button
                          key={opt.code}
                          type="button"
                          role="radio"
                          aria-checked={language === opt.code}
                          className={`inline-flex items-center gap-1.75 px-3 py-1.5 rounded-[9px] border text-xs cursor-pointer transition-colors ${
                            language === opt.code
                              ? "border-primary bg-primary/14 text-primary font-semibold"
                              : "border-border bg-background text-muted-foreground font-medium hover:text-foreground hover:border-muted-foreground"
                          }`}
                          onClick={() => void handleSelectLanguage(opt.code)}
                        >
                          <span className="text-2xs font-bold tracking-[0.05em] opacity-80">{opt.code.toUpperCase()}</span>
                          <span>{opt.nativeName}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3.5">{t("settings.themes.title")}</div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2" role="radiogroup" aria-label={t("settings.themes.aria")}>
                    {TERMINAL_THEMES.map((theme) => {
                      const active = theme.id === themeId;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`flex items-center gap-3 w-full py-2 px-2.5 border rounded-[10px] text-left transition-colors ${
                            active
                              ? "bg-elevated border-border"
                              : "bg-transparent border-transparent hover:bg-surface"
                          }`}
                          onClick={() => onSelectTheme(theme.id)}
                        >
                          <ThemeThumb theme={theme} />
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div
                              className="text-ui font-semibold text-foreground"
                              style={active ? { color: theme.accent } : undefined}
                            >
                              {theme.name}
                            </div>
                            <div className="text-label text-muted-foreground">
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
              <div className="flex flex-col gap-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      {t("settings.sessions.title")}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t("settings.sessions.sub")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border-strong bg-surface hover:bg-hover text-foreground text-label font-medium transition-colors cursor-pointer disabled:opacity-50"
                      onClick={() => void fetchSessions()}
                      disabled={loadingSessions}
                    >
                      <Icon name="refresh" size={14} className={loadingSessions ? "animate-spin" : ""} />
                      <span>{loadingSessions ? t("common.refreshing") : t("common.refresh")}</span>
                    </button>
                    {sessions.some((s) => !s.is_current) && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-destructive/30 bg-destructive/10 hover:bg-destructive/20 text-destructive text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                        onClick={() => void handleRevokeAllOther()}
                        disabled={revokingAll}
                      >
                        <Icon name="logout" size={14} />
                        <span>{revokingAll ? t("settings.sessions.signingOut") : t("settings.sessions.signOutAll")}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="border border-border rounded-xl bg-surface p-4 flex flex-col gap-3.5">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold uppercase tracking-[0.04em] text-foreground">{t("settings.sessions.title")}</span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-semibold bg-primary/15 text-primary border border-primary/30">{Math.min(sessions.length, 3)} / 3</span>
                      </div>
                      <div className="text-label text-muted-foreground mt-1">
                        {t("settings.sessions.hint")}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[0, 1, 2].map((slotIdx) => {
                      const slot = sessions[slotIdx];
                      const occupied = Boolean(slot);
                      const current = Boolean(slot?.is_current);
                      return (
                        <div
                          key={slotIdx}
                          className={`flex items-center gap-2 p-2.5 rounded-[10px] border min-w-0 ${occupied ? (current ? "border-solid opacity-100 border-primary bg-primary/14" : "border-solid opacity-100 border-border bg-elevated") : "border-dashed opacity-70 border-border bg-elevated"}`}
                        >
                          <span className={`size-2 rounded-full shrink-0 ${occupied ? (current ? "bg-primary" : "bg-success") : "bg-muted-foreground"}`} />
                          <div className="min-w-0 flex-1">
                            <div className="text-label font-semibold text-foreground truncate">
                              {occupied
                                ? slot.device_name || `${t("settings.tab.sessions")} ${slotIdx + 1}`
                                : t("settings.sessions.slotAvailable", { n: slotIdx + 1 })}
                            </div>
                            <div className="text-2xs text-muted-foreground truncate">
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
                  <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/15 px-3 py-2 text-label text-destructive">{sessionsError}</div>
                )}

                <div className="text-label font-bold uppercase tracking-[0.04em] text-muted-foreground">
                  {t("settings.sessions.connectedDevices", { count: sessions.length })}
                </div>

                {loadingSessions && sessions.length === 0 ? (
                  <div className="bg-background border border-border rounded-xl p-8 text-xs text-muted-foreground text-center space-y-2">
                    <div className="size-8 mx-auto border-2 border-primary border-t-transparent rounded-full animate-spin" />
                    <p>{t("settings.sessions.loading")}</p>
                  </div>
                ) : sessions.length === 0 ? (
                  <div className="bg-background border border-border rounded-xl p-6 text-xs text-muted-foreground text-center">{t("settings.sessions.empty")}</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {sessions.map((sess) => {
                      const busy = revokingId === sess.id;
                      const deviceLower = (sess.device_name || "").toLowerCase();
                      let deviceIcon: "monitor" | "laptop" | "terminal" | "smartphone" = "monitor";
                      if (deviceLower.includes("mac") || deviceLower.includes("darwin") || deviceLower.includes("laptop")) {
                        deviceIcon = "laptop";
                      } else if (deviceLower.includes("windows")) {
                        deviceIcon = "monitor";
                      } else if (deviceLower.includes("linux")) {
                        deviceIcon = "terminal";
                      } else if (deviceLower.includes("phone") || deviceLower.includes("android") || deviceLower.includes("ios") || deviceLower.includes("iphone")) {
                        deviceIcon = "smartphone";
                      }
                      return (
                        <div
                          key={sess.id}
                          className={`flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border bg-surface ${sess.is_current ? "border-primary" : "border-border"}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`size-9 rounded-[10px] flex items-center justify-center shrink-0 ${sess.is_current ? "bg-primary/14 text-primary" : "bg-elevated text-muted-foreground"}`}>
                              <Icon name={deviceIcon} size={16} />
                            </div>
                            <div className="flex flex-col gap-0.75 min-w-0">
                              <div className="flex items-center gap-2 text-ui font-semibold text-foreground flex-wrap">
                                <span>{sess.device_name || t("settings.sessions.desktopClient")}</span>
                                {sess.is_current && (
                                  <span className="text-2xs font-semibold py-0.5 px-1.75 rounded-full bg-success/14 text-success border border-success/30">{t("settings.sessions.currentDevice")}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-3 text-label text-muted-foreground font-mono flex-wrap">
                                <span>IP: {sess.ip_address || "-"}</span>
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
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-destructive/30 bg-destructive/10 hover:bg-destructive/20 text-destructive text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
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
              <div className="flex flex-col gap-3.5">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                    {t("settings.users.title")}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t("settings.users.sub")}
                  </div>
                </div>

                {/* Subscription Plan */}
                <div className="border border-border rounded-xl p-4 bg-surface flex flex-col gap-3 flex-row items-center justify-between gap-3.5 flex-wrap">
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground">{t("settings.users.planTitle")}</span>
                      {proActive ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-success/15 text-success border border-success/30">{t("settings.users.planPro")}</span>
                      ) : proExpired ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-destructive/15 text-destructive border border-destructive/30">{t("settings.users.planProExpired")}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-muted text-foreground border border-border-strong">{t("settings.users.planFree")}</span>
                      )}
                    </div>
                    <div className="text-label text-muted-foreground">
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
                            <strong className="text-destructive">{formattedSubscriptionEnd}</strong>.{" "}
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
                    <Button
                      variant={proExpired ? "destructive" : "default"}
                      className="inline-flex items-center gap-1.5 shrink-0"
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
                    </Button>
                  )}
                </div>

                {/* Display Name */}
                <div className="bg-background border border-border rounded-xl p-4">
                  <div>
                    <div className="text-xs font-semibold text-foreground">{t("settings.users.displayName")}</div>
                    <div className="text-label text-muted-foreground">
                      {t("settings.users.displayNameSub")}
                    </div>
                  </div>
                  {nameMessage && (
                    <div className={`rounded-[10px] px-3 py-2.5 text-xs border ${nameMessage.type === "success" ? "bg-success/12 border-success/30 text-success" : "bg-destructive/12 border-destructive/30 text-destructive"}`}>{nameMessage.text}</div>
                  )}
                  <form onSubmit={(e) => void handleSaveName(e)} className="flex items-center gap-2.5">
                    <input
                      type="text"
                      className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t("settings.users.displayNamePlaceholder")}
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      disabled={isSavingName || !name.trim() || name.trim() === user.name}
                    >
                      {isSavingName ? t("common.saving") : t("settings.users.saveName")}
                    </button>
                  </form>
                </div>

                {/* Email Address with OTP Change Workflow */}
                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground">{t("settings.users.emailTitle")}</div>
                      <div className="text-label text-muted-foreground">
                        {t("settings.users.emailSub")}
                      </div>
                    </div>
                    {user.email_verified ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-success/15 text-success border border-success/30">{t("settings.users.verified")}</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-warning/15 text-warning border border-warning/30">{t("settings.users.unverified")}</span>
                    )}
                  </div>
                  {emailMessage && (
                    <div className={`rounded-[10px] px-3 py-2.5 text-xs border ${emailMessage.type === "success" ? "bg-success/12 border-success/30 text-success" : "bg-destructive/12 border-destructive/30 text-destructive"}`}>{emailMessage.text}</div>
                  )}
                  <div className="flex items-center gap-2.5">
                    <input
                      type="email"
                      className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-xs text-muted-foreground cursor-not-allowed"
                      disabled
                      value={user.email}
                    />
                    {!isEditingEmail && (
                      <button
                        type="button"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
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
                    <form onSubmit={(e) => void handleRequestOtp(e)} className="bg-surface-alt border border-border rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-label font-medium text-muted-foreground mb-1">{t("settings.users.enterNewEmail")}</label>
                        <button
                          type="button"
                          className="p-0 border-0 bg-transparent text-primary hover:text-primary-hover text-label font-medium underline underline-offset-2 cursor-pointer"
                          onClick={() => {
                            setIsEditingEmail(false);
                            setNewEmail("");
                            setEmailMessage(null);
                          }}
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <input
                          type="email"
                          required
                          className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                          value={newEmail}
                          onChange={(e) => setNewEmail(e.target.value)}
                          placeholder="new.email@example.com"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          disabled={isSendingOtp || !newEmail.trim()}
                        >
                          {isSendingOtp ? t("settings.users.sendingCode") : t("settings.users.sendOtp")}
                        </button>
                      </div>
                    </form>
                  )}

                  {isEditingEmail && otpSent && (
                    <form onSubmit={(e) => void handleVerifyEmail(e)} className="bg-surface-alt border border-border rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-label font-medium text-muted-foreground mb-1">
                          {t("settings.users.enterOtpLabel")} <strong>{newEmail}</strong>
                        </label>
                        <button
                          type="button"
                          className="p-0 border-0 bg-transparent text-primary hover:text-primary-hover text-label font-medium underline underline-offset-2 cursor-pointer"
                          onClick={() => {
                            setOtpSent(false);
                            setOtpCode("");
                            setEmailMessage(null);
                          }}
                        >
                          {t("settings.users.changeEmailAddr")}
                        </button>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <input
                          type="text"
                          required
                          maxLength={6}
                          className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs font-mono tracking-widest text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                          placeholder="123456"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          disabled={isVerifyingEmail || otpCode.length !== 6}
                        >
                          {isVerifyingEmail ? t("auth.verifying") : t("settings.users.verifyUpdateEmail")}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Change Password */}
                <div className="bg-background border border-border rounded-xl p-4">
                  <div>
                    <div className="text-xs font-semibold text-foreground">{t("settings.users.changePassword")}</div>
                    <div className="text-label text-muted-foreground">
                      {t("settings.users.changePasswordSub")}
                    </div>
                  </div>
                  {passwordMessage && (
                    <div className={`rounded-[10px] px-3 py-2.5 text-xs border ${passwordMessage.type === "success" ? "bg-success/12 border-success/30 text-success" : "bg-destructive/12 border-destructive/30 text-destructive"}`}>{passwordMessage.text}</div>
                  )}
                  <form onSubmit={(e) => void handleUpdatePassword(e)} className="flex flex-col gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-label font-medium text-muted-foreground mb-1">{t("settings.users.currentPassword")}</label>
                      <div className="relative flex items-center">
                        <input
                          type={showOldPass ? "text" : "password"}
                          required
                          className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                          value={oldPassword}
                          onChange={(e) => setOldPassword(e.target.value)}
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          className="absolute right-2 bg-transparent border-0 p-1 text-muted-foreground cursor-pointer inline-flex items-center justify-center hover:text-foreground"
                          onClick={() => setShowOldPass((v) => !v)}
                          aria-label={showOldPass ? t("settings.users.hidePassword") : t("settings.users.showPassword")}
                        >
                          <Icon name={showOldPass ? "eyeOff" : "eye"} size={15} />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="block text-label font-medium text-muted-foreground mb-1">{t("settings.users.newPassword")}</label>
                        <div className="relative flex items-center">
                          <input
                            type={showNewPass ? "text" : "password"}
                            required
                            className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            className="absolute right-2 bg-transparent border-0 p-1 text-muted-foreground cursor-pointer inline-flex items-center justify-center hover:text-foreground"
                            onClick={() => setShowNewPass((v) => !v)}
                            aria-label={showNewPass ? t("settings.users.hidePassword") : t("settings.users.showPassword")}
                          >
                            <Icon name={showNewPass ? "eyeOff" : "eye"} size={15} />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-label font-medium text-muted-foreground mb-1">{t("settings.users.confirmNewPassword")}</label>
                        <div className="relative flex items-center">
                          <input
                            type={showConfirmPass ? "text" : "password"}
                            required
                            className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            className="absolute right-2 bg-transparent border-0 p-1 text-muted-foreground cursor-pointer inline-flex items-center justify-center hover:text-foreground"
                            onClick={() => setShowConfirmPass((v) => !v)}
                            aria-label={showConfirmPass ? t("settings.users.hidePassword") : t("settings.users.showPassword")}
                          >
                            <Icon name={showConfirmPass ? "eyeOff" : "eye"} size={15} />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                        disabled={isUpdatingPassword || !oldPassword || !newPassword || !confirmPassword}
                      >
                        {isUpdatingPassword ? t("settings.users.updatingPassword") : t("settings.users.updatePassword")}
                      </button>
                    </div>
                  </form>
                </div>

                {/* Connected Login Methods */}
                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-foreground">{t("settings.users.connectedMethods")}</div>
                      <div className="text-label text-muted-foreground">
                        {t("settings.users.connectedMethodsSub")}
                      </div>
                    </div>
                    {loadingLinks && <span className="text-label text-muted-foreground">{t("common.loading")}</span>}
                  </div>
                  {linkMessage && (
                    <div className={`rounded-[10px] px-3 py-2.5 text-xs border ${linkMessage.type === "success" ? "bg-success/12 border-success/30 text-success" : "bg-destructive/12 border-destructive/30 text-destructive"}`}>{linkMessage.text}</div>
                  )}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 border border-border rounded-[10px] bg-background">
                      <div>
                        <div className="text-xs font-semibold text-foreground">{t("settings.users.emailPassword")}</div>
                        <div className="text-label text-muted-foreground">
                          {hasPassword ? t("settings.users.passwordActive") : t("settings.users.noPasswordSet")}
                        </div>
                      </div>
                      {hasPassword ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold bg-success/15 text-success border border-success/30">{t("settings.users.connected")}</span>
                      ) : (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                          onClick={() => setShowSetPassword((v) => !v)}
                        >
                          {t("settings.users.setPassword")}
                        </button>
                      )}
                    </div>

                    {showSetPassword && !hasPassword && (
                      <form onSubmit={(e) => void handleSetPassword(e)} className="flex items-center gap-2.5">
                        <input
                          type="password"
                          className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                          value={setPwdValue}
                          onChange={(e) => setSetPwdValue(e.target.value)}
                          placeholder={t("settings.users.newPasswordMin")}
                        />
                        <button type="submit" className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50" disabled={settingPwd}>
                          {settingPwd ? t("common.saving") : t("common.save")}
                        </button>
                      </form>
                    )}

                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 border border-border rounded-[10px] bg-background">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="size-7.5 rounded-lg bg-surface border border-border flex items-center justify-center text-foreground shrink-0">
                          <GoogleLogo size={16} />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-foreground">Google</div>
                          <div className="text-label text-muted-foreground">
                            {googleIdentity
                              ? googleIdentity.provider_email || t("settings.users.connected")
                              : t("settings.users.notConnected")}
                          </div>
                        </div>
                      </div>
                      {googleIdentity ? (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                          disabled={linkBusy !== null}
                          onClick={() => void handleUnlinkOAuth("google")}
                        >
                          {linkBusy === "google" ? "..." : t("common.disconnect")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          disabled={linkBusy !== null}
                          onClick={() => void handleLinkOAuth("google")}
                        >
                          {linkBusy === "google" ? t("common.connecting") : t("settings.users.connectGoogle")}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3 px-3 py-2.5 border border-border rounded-[10px] bg-background">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="size-7.5 rounded-lg bg-surface border border-border flex items-center justify-center text-foreground shrink-0">
                          <GitHubLogo size={16} />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-foreground">GitHub</div>
                          <div className="text-label text-muted-foreground">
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
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                          disabled={linkBusy !== null}
                          onClick={() => void handleUnlinkOAuth("github")}
                        >
                          {linkBusy === "github" ? "..." : t("common.disconnect")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          disabled={linkBusy !== null}
                          onClick={() => void handleLinkOAuth("github")}
                        >
                          {linkBusy === "github" ? t("common.connecting") : t("settings.users.connectGithub")}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Recovery Code (E2EE Key) Card */}
                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3 flex-col items-start">
                    <div className="text-xs font-semibold text-foreground">{t("settings.users.recoveryTitle")}</div>
                    <div className="text-label text-muted-foreground">{t("settings.users.recoverySub")}</div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap mt-3">
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                      disabled={recoveryBusy}
                      onClick={() => {
                        setRecoveryMessage(null);
                        if (recoveryCode) {
                          setRecoveryCode(null);
                          setRecoveryMode("idle");
                        } else {
                          setRecoveryMode((m) => (m === "verify" ? "idle" : "verify"));
                          setRecoveryPassword("");
                        }
                      }}
                    >
                      {recoveryCode ? t("settings.users.hideRecovery") : t("settings.users.viewRecovery")}
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      disabled={recoveryBusy}
                      onClick={() => {
                        setRecoveryMessage(null);
                        setRecoveryMode((m) => (m === "rotate" ? "idle" : "rotate"));
                      }}
                    >
                      {t("settings.users.rotateRecovery")}
                    </button>
                  </div>

                  {recoveryMessage && (
                    <div className={`user-inline-msg ${recoveryMessage.type} mt-2.5`}>
                      {recoveryMessage.text}
                    </div>
                  )}

                  {recoveryMode === "verify" && !recoveryCode && (
                    <div className="bg-surface-alt border border-border rounded-xl p-4 space-y-2.5">
                      {hasPassword ? (
                        <form
                          className="flex flex-col gap-2.5"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!recoveryPassword.trim()) return;
                            setRecoveryBusy(true);
                            setRecoveryMessage(null);
                            try {
                              const code = await viewRecoveryCode(recoveryPassword);
                              setRecoveryCode(code);
                              setRecoveryMode("idle");
                              setRecoveryPassword("");
                            } catch (err) {
                              setRecoveryMessage({
                                type: "error",
                                text: err instanceof Error ? err.message : String(err),
                              });
                            } finally {
                              setRecoveryBusy(false);
                            }
                          }}
                        >
                          <div className="text-label text-muted-foreground mb-2">
                            {t("settings.users.verifyPasswordPrompt")}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <div className="user-password-wrap flex-1">
                              <input
                                type={showRecoveryPass ? "text" : "password"}
                                className="w-full rounded-lg border border-border-strong bg-surface-alt px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
                                placeholder={t("auth.password")}
                                value={recoveryPassword}
                                onChange={(e) => setRecoveryPassword(e.target.value)}
                                autoFocus
                              />
                              <button
                                type="button"
                                className="user-password-toggle"
                                onClick={() => setShowRecoveryPass((v) => !v)}
                                aria-label={t("auth.togglePassword")}
                              >
                                <Icon name={showRecoveryPass ? "eyeOff" : "eye"} size={14} />
                              </button>
                            </div>
                            <button
                              type="submit"
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              disabled={recoveryBusy || !recoveryPassword.trim()}
                            >
                              {recoveryBusy ? t("auth.verifying") : t("settings.users.verifyAndView")}
                            </button>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                              disabled={recoveryBusy}
                              onClick={() => setRecoveryMode("idle")}
                            >
                              {t("common.cancel")}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div>
                          <div className="text-label text-muted-foreground mb-2">
                            {t("settings.users.verifyOAuthPrompt")}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap mt-3">
                            {googleIdentity && (
                              <button
                                type="button"
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                                disabled={recoveryBusy}
                                onClick={async () => {
                                  setRecoveryBusy(true);
                                  setRecoveryMessage(null);
                                  try {
                                    const code = await viewRecoveryCodeViaOAuth("google");
                                    setRecoveryCode(code);
                                    setRecoveryMode("idle");
                                  } catch (err) {
                                    setRecoveryMessage({
                                      type: "error",
                                      text: err instanceof Error ? err.message : String(err),
                                    });
                                  } finally {
                                    setRecoveryBusy(false);
                                  }
                                }}
                              >
                                {t("settings.users.verifyWith", { provider: "Google" })}
                              </button>
                            )}
                            {githubIdentity && (
                              <button
                                type="button"
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                                disabled={recoveryBusy}
                                onClick={async () => {
                                  setRecoveryBusy(true);
                                  setRecoveryMessage(null);
                                  try {
                                    const code = await viewRecoveryCodeViaOAuth("github");
                                    setRecoveryCode(code);
                                    setRecoveryMode("idle");
                                  } catch (err) {
                                    setRecoveryMessage({
                                      type: "error",
                                      text: err instanceof Error ? err.message : String(err),
                                    });
                                  } finally {
                                    setRecoveryBusy(false);
                                  }
                                }}
                              >
                                {t("settings.users.verifyWith", { provider: "GitHub" })}
                              </button>
                            )}
                            <button
                              type="button"
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                              disabled={recoveryBusy}
                              onClick={() => setRecoveryMode("idle")}
                            >
                              {t("common.cancel")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {recoveryMode === "rotate" && (
                    <div className="mt-3 p-3 rounded-[10px] border border-warning/35 bg-warning/6">
                      <div className="text-label text-warning mb-2.5">
                        {t("settings.users.rotateConfirm")}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-3">
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          disabled={recoveryBusy}
                          onClick={async () => {
                            setRecoveryBusy(true);
                            setRecoveryMessage(null);
                            try {
                              const newCode = await rotateRecoveryCode();
                              setRecoveryCode(newCode);
                              setRecoveryMode("idle");
                              setRecoveryMessage({
                                type: "success",
                                text: t("settings.users.rotatedSuccess"),
                              });
                            } catch (err) {
                              setRecoveryMessage({
                                type: "error",
                                text: err instanceof Error ? err.message : String(err),
                              });
                            } finally {
                              setRecoveryBusy(false);
                            }
                          }}
                        >
                          {recoveryBusy ? t("settings.users.rotating") : t("settings.users.confirmRotate")}
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                          disabled={recoveryBusy}
                          onClick={() => setRecoveryMode("idle")}
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                    </div>
                  )}

                  {recoveryCode && (
                    <div className="mt-3 py-2.5 px-3 rounded-[10px] bg-background border border-primary/35 flex items-center justify-between gap-2.5 flex-wrap">
                      <code className="font-mono text-ui tracking-[0.04em] text-foreground select-text break-all">{recoveryCode}</code>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-label font-medium transition-colors cursor-pointer disabled:opacity-50"
                          onClick={() => {
                            navigator.clipboard.writeText(recoveryCode).catch(() => {});
                            setRecoveryCopied(true);
                            window.setTimeout(() => setRecoveryCopied(false), 1600);
                          }}
                        >
                          <Icon name="copy" size={12} /> {recoveryCopied ? t("common.copied") : t("common.copy")}
                        </button>
                        <button
                          type="button"
                          disabled={recoveryDownloading}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-label font-medium transition-colors cursor-pointer disabled:opacity-50"
                          onClick={() => void handleDownloadRecoveryCode()}
                        >
                          <Icon name={recoveryDownloading ? "loader" : recoveryDownloaded ? "checkCircle" : "download"} size={12} className={recoveryDownloading ? "animate-spin" : ""} />
                          <span>{recoveryDownloaded ? "Saved" : "Download"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : tab === "export" ? (
              <div className="flex flex-col gap-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3.5">{t("settings.export.title")}</div>
                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3 flex-col items-start">
                    <div className="text-xs font-semibold text-foreground">{t("settings.export.scope")}</div>
                    <div className="text-label text-muted-foreground">{t("settings.export.sub")}</div>
                  </div>
                  <div className="flex gap-2 flex-wrap mt-2.5">
                    <Button
                      size="sm"
                      variant={exportScope === "current" ? "default" : "secondary"}
                      onClick={() => setExportScope("current")}
                    >
                      {t("settings.export.currentWorkspace", { name: activeWorkspaceName })}
                    </Button>
                    {workspaces.length > 1 && (
                      <Button
                        size="sm"
                        variant={exportScope === "all" ? "default" : "secondary"}
                        onClick={() => setExportScope("all")}
                      >
                        {t("settings.export.allWorkspaces", { count: String(workspaces.length) })}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3 flex-col items-start mb-2.5">
                    <div className="text-xs font-semibold text-foreground">{t("settings.export.itemsTitle")}</div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                      <input
                        type="checkbox"
                        checked={exportHosts}
                        onChange={(e) => setExportHosts(e.target.checked)}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                          <span>{t("settings.export.hosts")}</span>
                          <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                            {t("settings.export.count", { count: String(exportCounts.hosts) })}
                          </span>
                        </div>
                        <div className="text-label text-muted-foreground">{t("settings.export.hostsDesc")}</div>
                      </div>
                    </label>

                    <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                      <input
                        type="checkbox"
                        checked={exportIdentities}
                        onChange={(e) => setExportIdentities(e.target.checked)}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                          <span>{t("settings.export.identities")}</span>
                          <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                            {t("settings.export.count", { count: String(exportCounts.identities) })}
                          </span>
                        </div>
                        <div className="text-label text-muted-foreground">{t("settings.export.identitiesDesc")}</div>
                      </div>
                    </label>

                    <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                      <input
                        type="checkbox"
                        checked={exportKeys}
                        onChange={(e) => setExportKeys(e.target.checked)}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                          <span>{t("settings.export.keys")}</span>
                          <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                            {t("settings.export.count", { count: String(exportCounts.keys) })}
                          </span>
                        </div>
                        <div className="text-label text-muted-foreground">{t("settings.export.keysDesc")}</div>
                      </div>
                    </label>

                    <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                      <input
                        type="checkbox"
                        checked={exportPortForwards}
                        onChange={(e) => setExportPortForwards(e.target.checked)}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                          <span>{t("settings.export.portForwards")}</span>
                          <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                            {t("settings.export.count", { count: String(exportCounts.portForwards) })}
                          </span>
                        </div>
                        <div className="text-label text-muted-foreground">{t("settings.export.portForwardsDesc")}</div>
                      </div>
                    </label>

                    <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                      <input
                        type="checkbox"
                        checked={exportSnippets}
                        onChange={(e) => setExportSnippets(e.target.checked)}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                          <span>{t("settings.export.snippets")}</span>
                          <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                            {t("settings.export.count", { count: String(exportCounts.snippets) })}
                          </span>
                        </div>
                        <div className="text-label text-muted-foreground">{t("settings.export.snippetsDesc")}</div>
                      </div>
                    </label>
                  </div>

                  <div className="mt-3.5 pt-3 border-t border-border">
                    <label className="flex items-center gap-3 py-0.5 px-3.5 cursor-pointer text-xs text-foreground">
                      <input
                        type="checkbox"
                        checked={exportIncludeSecrets}
                        onChange={(e) => setExportIncludeSecrets(e.target.checked)}
                      />
                      <span>{t("settings.export.includeSecrets")}</span>
                    </label>
                    {exportIncludeSecrets && (
                      <div className="mt-2 px-2.5 py-2 rounded-lg bg-warning/8 border border-warning/30 text-warning text-label">{t("settings.export.includeSecretsWarn")}</div>
                    )}
                  </div>

                  {exportMessage && (
                    <div className={`user-inline-msg ${exportMessage.type} mt-3`}>
                      {exportMessage.text}
                    </div>
                  )}

                  <div className="flex items-center gap-2 flex-wrap mt-3.5">
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      disabled={exportBusy || (!exportHosts && !exportIdentities && !exportKeys && !exportPortForwards && !exportSnippets)}
                      onClick={async () => {
                        if (!exportHosts && !exportIdentities && !exportKeys && !exportPortForwards && !exportSnippets) {
                          setExportMessage({ type: "error", text: t("settings.export.selectAtLeastOne") });
                          return;
                        }
                        setExportBusy(true);
                        setExportMessage(null);
                        try {
                          const { payload, counts } = await buildExportPayload();
                          const json = JSON.stringify(payload, null, 2);
                          const date = new Date().toISOString().slice(0, 10);
                          const defaultName = `koda-term-export-${date}.json`;
                          const targetPath = await Dialogs.SaveFile({
                            Title: t("settings.export.title"),
                            Filename: defaultName,
                            CanCreateDirectories: true,
                            Filters: [{ DisplayName: "JSON Files (*.json)", Pattern: "*.json" }],
                          });
                          if (!targetPath) {
                            return; // user cancelled
                          }
                          await writeExportFile(targetPath, json);
                          setExportMessage({
                            type: "success",
                            text: t("settings.export.success", {
                              hosts: String(counts.hosts),
                              identities: String(counts.identities),
                              keys: String(counts.keys),
                              portForwards: String(counts.portForwards),
                              snippets: String(counts.snippets),
                              file: targetPath,
                            }),
                          });
                        } catch (err) {
                          setExportMessage({
                            type: "error",
                            text: err instanceof Error ? err.message : String(err),
                          });
                        } finally {
                          setExportBusy(false);
                        }
                      }}
                    >
                      <Icon name="download" size={14} />
                      <span>{exportBusy ? t("settings.export.exporting") : t("settings.export.downloadBtn")}</span>
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                      disabled={exportBusy || (!exportHosts && !exportIdentities && !exportKeys && !exportPortForwards && !exportSnippets)}
                      onClick={async () => {
                        setExportBusy(true);
                        setExportMessage(null);
                        try {
                          const { payload } = await buildExportPayload();
                          await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
                          setExportMessage({ type: "success", text: t("settings.export.copiedSuccess") });
                        } catch (err) {
                          setExportMessage({
                            type: "error",
                            text: err instanceof Error ? err.message : String(err),
                          });
                        } finally {
                          setExportBusy(false);
                        }
                      }}
                    >
                      <Icon name="copy" size={14} />
                      <span>{t("settings.export.copyBtn")}</span>
                    </button>
                  </div>
                </div>

                {/* Import Data Card */}
                <div className="bg-background border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3 flex-col items-start">
                    <div className="text-xs font-semibold text-foreground">{t("settings.import.title")}</div>
                    <div className="text-label text-muted-foreground">
                      {t("settings.import.sub", { name: activeWorkspaceName })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap mt-3">
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                      disabled={importBusy}
                      onClick={async () => {
                        setImportMessage(null);
                        try {
                          const picked = await Dialogs.OpenFile({
                            Title: t("settings.import.title"),
                            CanChooseFiles: true,
                            CanChooseDirectories: false,
                            AllowsMultipleSelection: false,
                            Filters: [{ DisplayName: "JSON Files (*.json)", Pattern: "*.json" }],
                          });
                          const filePath = Array.isArray(picked) ? picked[0] : picked;
                          if (!filePath) return;
                          const raw = await readImportFile(filePath);
                          const parsed = JSON.parse(raw) as Record<string, unknown>;
                          const asArr = (v: unknown): Record<string, unknown>[] =>
                            Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Record<string, unknown>[]) : [];
                          const next = {
                            folders: asArr(parsed.folders),
                            hosts: asArr(parsed.hosts),
                            identities: asArr(parsed.identities),
                            keys: asArr(parsed.keys),
                            portForwards: asArr(parsed.portForwards),
                            snippets: asArr(parsed.snippets),
                          };
                          const total =
                            next.hosts.length +
                            next.identities.length +
                            next.keys.length +
                            next.portForwards.length +
                            next.snippets.length;
                          if (total === 0) {
                            setImportData(null);
                            setImportFileName("");
                            setImportMessage({ type: "error", text: t("settings.import.emptyFile") });
                            return;
                          }
                          setImportData(next);
                          setImportFileName(filePath.split(/[\\/]/).pop() || filePath);
                          setImportHosts(next.hosts.length > 0);
                          setImportIdentities(next.identities.length > 0);
                          setImportKeys(next.keys.length > 0);
                          setImportPortForwards(next.portForwards.length > 0);
                          setImportSnippets(next.snippets.length > 0);
                        } catch (err) {
                          setImportData(null);
                          setImportFileName("");
                          setImportMessage({
                            type: "error",
                            text: err instanceof Error ? err.message : t("settings.import.invalidFile"),
                          });
                        }
                      }}
                    >
                      <Icon name="upload" size={14} />
                      <span>{t("settings.import.pickBtn")}</span>
                    </button>
                    {importData && (
                      <button
                        type="button"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-strong bg-elevated hover:bg-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                        disabled={importBusy}
                        onClick={() => {
                          setImportData(null);
                          setImportFileName("");
                          setImportMessage(null);
                        }}
                      >
                        {t("settings.import.clear")}
                      </button>
                    )}
                  </div>

                  {importData && (
                    <div className="bg-surface-alt border border-border rounded-xl p-4 space-y-2.5">
                      <div className="text-label text-muted-foreground mt-0.5 font-mono mb-2.5">
                        {importFileName}
                      </div>
                      <div className="flex flex-col gap-2">
                        {importData.hosts.length > 0 && (
                          <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                            <input
                              type="checkbox"
                              checked={importHosts}
                              onChange={(e) => setImportHosts(e.target.checked)}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                                <span>{t("settings.export.hosts")}</span>
                                <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                                  {t("settings.export.count", { count: String(importData.hosts.length) })}
                                </span>
                              </div>
                            </div>
                          </label>
                        )}
                        {importData.identities.length > 0 && (
                          <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                            <input
                              type="checkbox"
                              checked={importIdentities}
                              onChange={(e) => setImportIdentities(e.target.checked)}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                                <span>{t("settings.export.identities")}</span>
                                <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                                  {t("settings.export.count", { count: String(importData.identities.length) })}
                                </span>
                              </div>
                            </div>
                          </label>
                        )}
                        {importData.keys.length > 0 && (
                          <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                            <input
                              type="checkbox"
                              checked={importKeys}
                              onChange={(e) => setImportKeys(e.target.checked)}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                                <span>{t("settings.export.keys")}</span>
                                <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                                  {t("settings.export.count", { count: String(importData.keys.length) })}
                                </span>
                              </div>
                            </div>
                          </label>
                        )}
                        {importData.portForwards.length > 0 && (
                          <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                            <input
                              type="checkbox"
                              checked={importPortForwards}
                              onChange={(e) => setImportPortForwards(e.target.checked)}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                                <span>{t("settings.export.portForwards")}</span>
                                <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                                  {t("settings.export.count", { count: String(importData.portForwards.length) })}
                                </span>
                              </div>
                            </div>
                          </label>
                        )}
                        {importData.snippets.length > 0 && (
                          <label className="flex items-center gap-3 px-3.5 py-3 rounded-[10px] bg-background border border-border cursor-pointer transition-colors hover:border-primary bg-background border border-border rounded-xl">
                            <input
                              type="checkbox"
                              checked={importSnippets}
                              onChange={(e) => setImportSnippets(e.target.checked)}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-ui font-semibold text-foreground">
                                <span>{t("settings.export.snippets")}</span>
                                <span className="text-label font-semibold py-px px-1.75 rounded-full bg-white/7 text-muted-foreground shrink-0">
                                  {t("settings.export.count", { count: String(importData.snippets.length) })}
                                </span>
                              </div>
                            </div>
                          </label>
                        )}
                      </div>

                      <div className="mt-3">
                        <div className="text-label text-muted-foreground mb-1.5 font-semibold">
                          {t("settings.import.mode")}
                        </div>
                        <div className="grid grid-cols-3 border border-border rounded-lg overflow-hidden bg-surface">
                          {(["skip", "overwrite", "duplicate"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={`border-0 bg-transparent py-2 px-1.5 text-xs font-semibold text-muted-foreground border-r border-border last:border-r-0 hover:text-foreground cursor-pointer ${importMode === m ? "active" : ""}`}
                              onClick={() => setImportMode(m)}
                            >
                              {t(`settings.import.mode.${m}`)}
                            </button>
                          ))}
                        </div>
                        <div className="text-label text-muted-foreground mt-1.5">
                          {t(`settings.import.modeDesc.${importMode}`)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap mt-3">
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          disabled={
                            importBusy ||
                            (!(importHosts && importData.hosts.length > 0) &&
                              !(importIdentities && importData.identities.length > 0) &&
                              !(importKeys && importData.keys.length > 0) &&
                              !(importPortForwards && importData.portForwards.length > 0) &&
                              !(importSnippets && importData.snippets.length > 0))
                          }
                          onClick={async () => {
                            setImportBusy(true);
                            setImportMessage(null);
                            try {
                              const [existingFolders, existingHosts, existingKc, existingPfs] = await Promise.all([
                                listFolders(workspaceId),
                                listHosts(workspaceId),
                                listKeychainItems(workspaceId),
                                listPortForwards(workspaceId),
                              ]);
                              const folderIds = new Set(existingFolders.map((f) => f.id));
                              const hostIds = new Set(existingHosts.map((h) => h.id));
                              const kcIds = new Set(existingKc.map((k) => k.id));
                              const pfIds = new Set(existingPfs.map((p) => p.id));

                              const folderMap = new Map<string, string>();
                              const kcMap = new Map<string, string>();
                              const hostMap = new Map<string, string>();

                              let addedKeys = 0;
                              let addedIds = 0;
                              let addedHosts = 0;
                              let addedPfs = 0;
                              let addedSnippets = 0;
                              let updated = 0;
                              let skipped = 0;

                              const str = (v: unknown, fb = "") => (typeof v === "string" ? v : fb);
                              const num = (v: unknown, fb = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fb);

                              // 1. Folders (if importing hosts)
                              if (importHosts) {
                                const pending = [...importData.folders];
                                for (let pass = 0; pass < 5 && pending.length > 0; pass++) {
                                  const nextPending: Record<string, unknown>[] = [];
                                  for (const f of pending) {
                                    const origId = str(f.id) || crypto.randomUUID();
                                    const rawParent = typeof f.parentId === "string" && f.parentId ? f.parentId : null;
                                    const mappedParent = rawParent ? (folderMap.get(rawParent) ?? (folderIds.has(rawParent) ? rawParent : null)) : null;
                                    if (rawParent && !mappedParent && pass < 4) {
                                      nextPending.push(f);
                                      continue;
                                    }

                                    if (importMode === "duplicate") {
                                      const newId = crypto.randomUUID();
                                      await insertFolder({
                                        id: newId,
                                        workspaceId,
                                        parentId: mappedParent,
                                        name: str(f.name, "Folder"),
                                      });
                                      folderMap.set(origId, newId);
                                      folderIds.add(newId);
                                    } else if (folderIds.has(origId)) {
                                      if (importMode === "overwrite") {
                                        await updateFolder({
                                          id: origId,
                                          workspaceId,
                                          parentId: mappedParent,
                                          name: str(f.name, "Folder"),
                                        });
                                      }
                                      folderMap.set(origId, origId);
                                    } else {
                                      await insertFolder({
                                        id: origId,
                                        workspaceId,
                                        parentId: mappedParent,
                                        name: str(f.name, "Folder"),
                                      });
                                      folderMap.set(origId, origId);
                                      folderIds.add(origId);
                                    }
                                  }
                                  pending.length = 0;
                                  pending.push(...nextPending);
                                }
                              }

                              // 2. Keys
                              if (importKeys) {
                                for (const k of importData.keys) {
                                  const origId = str(k.id) || crypto.randomUUID();
                                  const baseItem = {
                                    workspaceId,
                                    kind: "private_key" as const,
                                    name: str(k.name, "Key"),
                                    keyType: str(k.keyType),
                                    publicKey: str(k.publicKey),
                                    privateKey: str(k.privateKey),
                                    passphrase: str(k.passphrase),
                                  };
                                  if (importMode === "duplicate") {
                                    const newId = crypto.randomUUID();
                                    await insertKeychainItem({ id: newId, ...baseItem });
                                    kcMap.set(origId, newId);
                                    kcIds.add(newId);
                                    addedKeys++;
                                  } else if (kcIds.has(origId)) {
                                    if (importMode === "overwrite") {
                                      await updateKeychainItem({ id: origId, ...baseItem });
                                      updated++;
                                    } else {
                                      skipped++;
                                    }
                                    kcMap.set(origId, origId);
                                  } else {
                                    await insertKeychainItem({ id: origId, ...baseItem });
                                    kcMap.set(origId, origId);
                                    kcIds.add(origId);
                                    addedKeys++;
                                  }
                                }
                              }

                              // 3. Identities
                              if (importIdentities) {
                                for (const it of importData.identities) {
                                  const origId = str(it.id) || crypto.randomUUID();
                                  const rawLinked = typeof it.linkedKeyId === "string" && it.linkedKeyId ? it.linkedKeyId : null;
                                  const mappedLinked = rawLinked ? (kcMap.get(rawLinked) ?? (kcIds.has(rawLinked) ? rawLinked : null)) : null;
                                  const baseItem = {
                                    workspaceId,
                                    kind: "credentials" as const,
                                    name: str(it.name, "Identity"),
                                    username: str(it.username),
                                    password: str(it.password),
                                    linkedKeyId: mappedLinked,
                                  };
                                  if (importMode === "duplicate") {
                                    const newId = crypto.randomUUID();
                                    await insertKeychainItem({ id: newId, ...baseItem });
                                    kcMap.set(origId, newId);
                                    kcIds.add(newId);
                                    addedIds++;
                                  } else if (kcIds.has(origId)) {
                                    if (importMode === "overwrite") {
                                      await updateKeychainItem({ id: origId, ...baseItem });
                                      updated++;
                                    } else {
                                      skipped++;
                                    }
                                    kcMap.set(origId, origId);
                                  } else {
                                    await insertKeychainItem({ id: origId, ...baseItem });
                                    kcMap.set(origId, origId);
                                    kcIds.add(origId);
                                    addedIds++;
                                  }
                                }
                              }

                              // 4. Hosts
                              if (importHosts) {
                                for (const h of importData.hosts) {
                                  const origId = str(h.id) || crypto.randomUUID();
                                  const rawFolder = typeof h.folderId === "string" && h.folderId ? h.folderId : null;
                                  const mappedFolder = rawFolder ? (folderMap.get(rawFolder) ?? (folderIds.has(rawFolder) ? rawFolder : null)) : null;
                                  const rawKc = typeof h.keychainId === "string" && h.keychainId ? h.keychainId : null;
                                  const mappedKc = rawKc ? (kcMap.get(rawKc) ?? (kcIds.has(rawKc) ? rawKc : null)) : null;
                                  const authRaw = str(h.authType, "keychain");
                                  const authType: "keychain" | "password" | "private_key" | "identity_file" =
                                    authRaw === "password" || authRaw === "private_key" || authRaw === "identity_file"
                                      ? authRaw
                                      : "keychain";
                                  const baseHost = {
                                    workspaceId,
                                    folderId: mappedFolder,
                                    name: str(h.name, str(h.host, "Host")),
                                    host: str(h.host),
                                    user: str(h.user, "root"),
                                    port: num(h.port, 22),
                                    authType,
                                    identity: str(h.identity) || undefined,
                                    keychainId: mappedKc,
                                    password: str(h.password) || undefined,
                                    privateKey: str(h.privateKey) || undefined,
                                    passphrase: str(h.passphrase) || undefined,
                                  };
                                  if (importMode === "duplicate") {
                                    const newId = crypto.randomUUID();
                                    await insertHost({ id: newId, ...baseHost });
                                    hostMap.set(origId, newId);
                                    hostIds.add(newId);
                                    addedHosts++;
                                  } else if (hostIds.has(origId)) {
                                    if (importMode === "overwrite") {
                                      await updateHost({ id: origId, ...baseHost });
                                      updated++;
                                    } else {
                                      skipped++;
                                    }
                                    hostMap.set(origId, origId);
                                  } else {
                                    await insertHost({ id: origId, ...baseHost });
                                    hostMap.set(origId, origId);
                                    hostIds.add(origId);
                                    addedHosts++;
                                  }
                                }
                              }

                              // 5. Port Forwarding
                              if (importPortForwards) {
                                for (const pf of importData.portForwards) {
                                  const origId = str(pf.id) || crypto.randomUUID();
                                  const rawHost = str(pf.hostId);
                                  const mappedHost = hostMap.get(rawHost) ?? rawHost;
                                  const kindRaw = str(pf.kind, "local");
                                  const kind: "local" | "remote" | "dynamic" =
                                    kindRaw === "remote" || kindRaw === "dynamic" ? kindRaw : "local";
                                  const basePf = {
                                    workspaceId,
                                    name: str(pf.name, "Tunnel"),
                                    kind,
                                    hostId: mappedHost,
                                    bindAddress: str(pf.bindAddress, "127.0.0.1"),
                                    localPort: num(pf.localPort, 0),
                                    remoteHost: str(pf.remoteHost, "127.0.0.1"),
                                    remotePort: num(pf.remotePort, 0),
                                  };
                                  if (importMode === "duplicate") {
                                    const newId = crypto.randomUUID();
                                    await insertPortForward({ id: newId, ...basePf });
                                    pfIds.add(newId);
                                    addedPfs++;
                                  } else if (pfIds.has(origId)) {
                                    if (importMode === "overwrite") {
                                      await updatePortForward({ id: origId, ...basePf });
                                      updated++;
                                    } else {
                                      skipped++;
                                    }
                                  } else {
                                    await insertPortForward({ id: origId, ...basePf });
                                    pfIds.add(origId);
                                    addedPfs++;
                                  }
                                }
                              }

                              // 6. Snippets
                              if (importSnippets) {
                                const existingSnippets = await listSnippets();
                                const snByLabel = new Map<string, number>();
                                existingSnippets.forEach((s) => {
                                  if (s.id) snByLabel.set(s.label.toLowerCase(), s.id);
                                });
                                for (const sn of importData.snippets) {
                                  const label = str(sn.label).trim();
                                  const cmd = str(sn.cmd).trim();
                                  if (!label || !cmd) continue;
                                  const existingId = snByLabel.get(label.toLowerCase());
                                  if (importMode === "duplicate") {
                                    await insertSnippet({ label, cmd });
                                    addedSnippets++;
                                  } else if (existingId) {
                                    if (importMode === "overwrite") {
                                      await updateSnippet({ id: existingId, label, cmd });
                                      updated++;
                                    } else {
                                      skipped++;
                                    }
                                  } else {
                                    const created = await insertSnippet({ label, cmd });
                                    if (created?.id) snByLabel.set(label.toLowerCase(), created.id);
                                    addedSnippets++;
                                  }
                                }
                              }

                              setImportMessage({
                                type: "success",
                                text: t("settings.import.success", {
                                  hosts: String(addedHosts),
                                  identities: String(addedIds),
                                  keys: String(addedKeys),
                                  portForwards: String(addedPfs),
                                  snippets: String(addedSnippets),
                                  updated: String(updated),
                                  skipped: String(skipped),
                                }),
                              });
                              setImportData(null);
                              setImportFileName("");
                              setExportRefreshTick((n) => n + 1);
                            } catch (err) {
                              setImportMessage({
                                type: "error",
                                text: err instanceof Error ? err.message : String(err),
                              });
                            } finally {
                              setImportBusy(false);
                            }
                          }}
                        >
                          <Icon name="upload" size={14} />
                          <span>{importBusy ? t("settings.import.importing") : t("settings.import.importBtn")}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {importMessage && (
                    <div className={`user-inline-msg ${importMessage.type} mt-3`}>
                      {importMessage.text}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3.5">{t("settings.about.title")}</div>

                <div className="bg-background border border-border rounded-xl p-5">
                  <div className="flex items-center gap-3.5">
                    <img src="/icon.png" alt="Koda Term" className="size-12 rounded-xl object-cover shrink-0" />
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="text-base font-bold text-foreground">{appInfo?.name ?? "Koda Term"}</div>
                      <div className="text-xs text-muted-foreground">{t("settings.about.desc")}</div>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-semibold bg-primary/15 text-primary border border-primary/30">
                          {formatVersion(appInfo?.version)}
                        </span>
                        {appInfo && appInfo.platformOS !== "-" && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-medium bg-elevated text-muted-foreground border border-border-strong">
                            {appInfo.platformOS} · {appInfo.arch} ({appInfo.packageType})
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3.5 flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-sm shadow-blue-600/20 transition-colors cursor-pointer disabled:opacity-50"
                      onClick={() => void handleCheckUpdate()}
                      disabled={checking || downloading || installing}
                    >
                      <Icon name="refresh" size={14} className={checking ? "animate-spin" : ""} />
                      <span>{checking ? t("settings.about.checking") : t("settings.about.checkUpdates")}</span>
                    </button>
                    {lastCheckedAt && (
                      <span className="text-2xs text-muted-foreground font-mono">
                        Last checked: {lastCheckedAt}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                    <div className="p-3 rounded-lg bg-surface border border-border">
                      <span className="text-2xs text-muted-foreground uppercase tracking-wider block">Current Version</span>
                      <span className="text-sm font-mono font-semibold text-foreground mt-0.5 block">
                        {formatVersion(appInfo?.version || updateInfo?.currentVersion)}
                      </span>
                    </div>
                    <div className="p-3 rounded-lg bg-surface border border-border">
                      <span className={`text-2xs uppercase tracking-wider block ${updateInfo?.hasUpdate ? "text-success" : "text-muted-foreground"}`}>
                        Latest Version
                      </span>
                      <span className={`text-sm font-mono font-bold mt-0.5 block ${updateInfo?.hasUpdate ? "text-success" : "text-foreground"}`}>
                        {updateInfo?.latestVersion ? formatVersion(updateInfo.latestVersion) : formatVersion(appInfo?.version)}
                      </span>
                    </div>
                  </div>
                </div>

                {updateError && (
                  <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/15 px-3 py-2 text-label text-destructive">{updateError}</div>
                )}

                {updateInfo && !updateInfo.hasUpdate && (
                  <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/15 px-3 py-2 text-label text-success">
                    {t("settings.about.upToDate", { version: formatVersion(updateInfo.currentVersion) })}
                  </div>
                )}

                {updateInfo && updateInfo.hasUpdate && (
                  <div className="bg-background border border-border rounded-xl p-5">
                    <div className="flex justify-between items-start gap-2.5">
                      <div>
                        <div className="text-sm font-semibold text-foreground">
                          {t("settings.about.updateAvailable", { version: formatVersion(updateInfo.latestVersion) })}
                        </div>
                        {updateInfo.releaseTitle && (
                          <div className="text-xs text-muted-foreground mt-0.5">{updateInfo.releaseTitle}</div>
                        )}
                      </div>
                      {updateInfo.assetSize > 0 && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-medium bg-elevated text-muted-foreground border border-border-strong">
                          {formatBytes(updateInfo.assetSize)}
                        </span>
                      )}
                    </div>

                    {updateInfo.releaseNotes && (
                      <pre className="rounded-xl bg-surface-alt border border-border p-3 text-label text-foreground font-sans leading-relaxed">{updateInfo.releaseNotes}</pre>
                    )}

                    {(downloading || readyToInstall || installing) && (
                      <div className="p-3 rounded-lg bg-surface-alt border border-border space-y-2 my-3">
                        <div className="flex items-center justify-between text-label">
                          <span className="font-semibold text-foreground">
                            {installing
                              ? "Launching installer & restarting..."
                              : readyToInstall
                                ? "Download complete! Ready to install."
                                : "Downloading update in app..."}
                          </span>
                          <span className="font-mono font-semibold text-foreground">
                            {Math.round(updateProgress.percent || 0)}%
                          </span>
                        </div>
                        <div className="h-2 w-full bg-background rounded-full overflow-hidden border border-border">
                          <div
                            className="h-full bg-primary rounded-full transition-all duration-200"
                            style={{ width: `${Math.max(5, Math.min(100, updateProgress.percent || 0))}%` }}
                          />
                        </div>
                        {updateProgress.downloaded > 0 && (
                          <div className="text-2xs text-muted-foreground font-mono">
                            {formatBytes(updateProgress.downloaded)} of{" "}
                            {formatBytes(updateProgress.total || updateInfo.assetSize)}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2.5">
                      <span className="text-label text-muted-foreground">
                        {updateInfo.publishedAt
                          ? t("settings.about.released", { date: updateInfo.publishedAt })
                          : ""}
                      </span>
                      {readyToInstall ? (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-success hover:bg-success/90 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          onClick={() => void handleApplyUpdate()}
                          disabled={installing}
                        >
                          {installing ? "Applying..." : "Install & Restart"}
                        </button>
                      ) : downloading ? (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary/60 text-white/80 text-xs font-semibold cursor-not-allowed"
                          disabled
                        >
                          {`Downloading... (${Math.round(updateProgress.percent || 0)}%)`}
                        </button>
                      ) : updateInfo.downloadUrl ? (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border-0 bg-primary hover:bg-primary-hover text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          onClick={() => void handleDownload()}
                        >
                          {t("settings.about.downloadUpdate")}
                        </button>
                      ) : null}
                    </div>
                  </div>
                )}

                <div className="h-px bg-border my-1" />

                <div className="flex items-center justify-between gap-4 py-3.5 px-4 border border-border rounded-xl bg-background">
                  <div>
                    <div className="text-ui font-semibold text-foreground">{t("settings.about.startupTitle")}</div>
                    <div className="text-label text-muted-foreground mt-0.5 leading-snug">{t("settings.about.startupDesc")}</div>
                  </div>
                  <button
                    type="button"
                    className={`shrink-0 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      checkStartup
                        ? "bg-success/16 border-success text-success"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => {
                      const next = !checkStartup;
                      setCheckStartup(next);
                      setCheckUpdatesOnStartup(next);
                    }}
                  >
                    {checkStartup ? t("settings.about.enabled") : t("settings.about.disabled")}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4 py-3.5 px-4 border border-border rounded-xl bg-background">
                  <div>
                    <div className="text-ui font-semibold text-foreground">{t("settings.about.periodicTitle")}</div>
                    <div className="text-label text-muted-foreground mt-0.5 leading-snug">{t("settings.about.periodicDesc")}</div>
                  </div>
                  <button
                    type="button"
                    className={`shrink-0 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      checkPeriodic
                        ? "bg-success/16 border-success text-success"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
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

      <Dialog
        open={Boolean(pendingSessionConfirm)}
        onClose={() => {
          if (!revokingId && !revokingAll) setPendingSessionConfirm(null);
        }}
        closeOnBackdrop={!revokingId && !revokingAll}
        closeOnEscape={!revokingId && !revokingAll}
        overlayClassName="z-[120] bg-black/70 backdrop-blur-xs"
        className="w-full max-w-sm bg-surface border-border-strong rounded-xl shadow-2xl"
      >
        <DialogHeader className="px-5 py-3.5 bg-background border-border">
          <div className="flex items-center gap-2.5">
            <div className="size-8 rounded-lg bg-destructive/15 border border-destructive/30 text-destructive flex items-center justify-center shrink-0">
              <Icon name="logout" size={16} />
            </div>
            <DialogTitle className="text-sm font-semibold text-foreground">
              {pendingSessionConfirm?.type === "all"
                ? t("settings.sessions.signOutAll") || "Sign Out All Other Devices"
                : t("settings.sessions.signOut") || "Sign Out Session"}
            </DialogTitle>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setPendingSessionConfirm(null)}
            disabled={Boolean(revokingId) || revokingAll}
            className="size-7 text-muted-foreground hover:text-foreground"
            aria-label="Close"
          >
            <Icon name="x" size={14} />
          </Button>
        </DialogHeader>
        <DialogBody className="p-5">
          <p className="text-xs text-muted-foreground leading-relaxed m-0">
            {pendingSessionConfirm?.type === "all"
              ? t("settings.sessions.confirmSignOutAll") || "Are you sure you want to sign out all other devices?"
              : t("settings.sessions.confirmSignOut") || "Are you sure you want to sign out this session?"}
          </p>
        </DialogBody>
        <DialogFooter className="px-5 py-3 bg-background border-border gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPendingSessionConfirm(null)}
            disabled={Boolean(revokingId) || revokingAll}
          >
            {t("common.cancel") || "Cancel"}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => void handleConfirmSessionSignOut()}
            disabled={Boolean(revokingId) || revokingAll}
          >
            {revokingId || revokingAll
              ? t("settings.sessions.signingOut") || "Signing out..."
              : t("settings.sessions.signOut") || "Sign Out"}
          </Button>
        </DialogFooter>
      </Dialog>
      {toast && (
        <div className="fixed bottom-5 right-5 z-[60] max-w-sm w-full pointer-events-none select-none">
          <div
            className={`pointer-events-auto flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border bg-elevated shadow-xl ${
              toast.type === "success" ? "border-success/30 text-success" : "border-destructive/30 text-destructive"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Icon name={toast.type === "success" ? "checkCircle" : "alertCircle"} size={16} />
              <span className="text-xs font-medium text-foreground truncate">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
