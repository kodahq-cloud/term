import React, { useEffect, useState } from "react";
import {
  applyUpdate,
  cancelUpdateDownload,
  downloadAndStage,
  onUpdateProgress,
  openDownloadURL,
  type UpdateInfo,
  type UpdateProgress,
} from "../update";

interface UpdateModalProps {
  isOpen: boolean;
  updateInfo: UpdateInfo | null;
  onClose: () => void;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function getPlatformLabel(os?: string): string {
  switch (os) {
    case "windows":
      return "Windows Installer (User Scope • No Admin/Root Required)";
    case "darwin":
      return "macOS Application Package";
    case "linux":
      return "Linux Package (.deb / .rpm / AppImage)";
    default:
      return "Desktop Installer";
  }
}

export const UpdateModal: React.FC<UpdateModalProps> = ({ isOpen, updateInfo, onClose }) => {
  const [progress, setProgress] = useState<UpdateProgress>({
    status: "idle",
    downloaded: 0,
    total: 0,
    percent: 0,
  });
  const [isDownloading, setIsDownloading] = useState(false);
  const [isReadyToInstall, setIsReadyToInstall] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [stagedPath, setStagedPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    const unsub = onUpdateProgress((data) => {
      if (!data) return;
      setProgress(data);
      if (data.status === "error") {
        setIsDownloading(false);
        setIsInstalling(false);
        setIsReadyToInstall(false);
        setErrorMsg(data.error || "Update failed");
      } else if (data.status === "completed") {
        setIsDownloading(false);
        setIsReadyToInstall(true);
      }
    });
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDownloading && !isInstalling) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isDownloading, isInstalling, onClose]);

  if (!isOpen || !updateInfo || !updateInfo.hasUpdate) return null;

  const latestVersionLabel = updateInfo.latestVersion.startsWith("v")
    ? updateInfo.latestVersion
    : `v${updateInfo.latestVersion}`;
  const currentVersionLabel = `v${updateInfo.currentVersion.replace(/^v/i, "")}`;
  const pct = Math.min(100, Math.max(0, Math.round(progress.percent || 0)));

  const handleStartDownload = async () => {
    setErrorMsg(null);
    setIsDownloading(true);
    setIsReadyToInstall(false);
    setIsInstalling(false);
    setStagedPath(null);
    setProgress({
      status: "downloading",
      downloaded: 0,
      total: updateInfo.assetSize || 0,
      percent: 0,
    });

    try {
      const destPath = await downloadAndStage(updateInfo);
      setStagedPath(destPath);
      setIsDownloading(false);
      setIsReadyToInstall(true);
    } catch (err: any) {
      const msg = err?.message || String(err) || "Failed to download update";
      setIsDownloading(false);
      setIsReadyToInstall(false);
      if (!/cancel/i.test(msg)) {
        setErrorMsg(msg);
      }
    }
  };

  const handleApplyUpdate = async () => {
    if (!stagedPath) return;
    setErrorMsg(null);
    setIsInstalling(true);
    try {
      await applyUpdate(stagedPath);
    } catch (err: any) {
      setIsInstalling(false);
      setErrorMsg(err?.message || String(err) || "Failed to launch installer");
    }
  };

  const handleCancelDownload = async () => {
    try {
      await cancelUpdateDownload();
    } catch {
      /* ignore */
    }
    setIsDownloading(false);
    setIsReadyToInstall(false);
    setIsInstalling(false);
    setProgress({
      status: "idle",
      downloaded: 0,
      total: 0,
      percent: 0,
    });
  };

  const handleOpenInBrowser = async () => {
    if (!updateInfo.downloadUrl) return;
    await openDownloadURL(updateInfo.downloadId, updateInfo.downloadUrl);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-xs select-none p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isDownloading && !isInstalling) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Update Available"
        className="w-full max-w-lg rounded-2xl bg-[var(--koda-surface)] border border-[var(--koda-border-strong)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--koda-border)] px-6 py-4 bg-[var(--koda-bg)]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-[var(--koda-accent)]/15 border border-[var(--koda-accent)]/30 text-[var(--koda-accent)] flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--koda-text)] m-0">Update Available</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  {latestVersionLabel}
                </span>
              </div>
              <p className="text-[11px] text-[var(--koda-text-muted)] m-0 mt-0.5">
                A newer version of Koda Term was found. Would you like to update now?
              </p>
            </div>
          </div>
          {!isDownloading && !isInstalling && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg border-0 bg-transparent text-[var(--koda-text-muted)] hover:text-white hover:bg-[var(--koda-hover)] transition-colors cursor-pointer flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs">
          {/* Version comparison card */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--koda-bg)] border border-[var(--koda-border)]">
            <div>
              <span className="text-[10px] text-[var(--koda-text-muted)] uppercase font-medium tracking-wider">
                Current Version
              </span>
              <p className="text-sm font-semibold text-[var(--koda-text)] font-mono m-0 mt-0.5">
                {currentVersionLabel}
              </p>
            </div>
            <div>
              <span className="text-[10px] text-emerald-400 uppercase font-medium tracking-wider">
                Latest Release
              </span>
              <p className="text-sm font-bold text-emerald-400 font-mono m-0 mt-0.5 flex items-center gap-1.5">
                {latestVersionLabel}
                <span className="material-symbols-outlined text-[16px]">check_circle</span>
              </p>
            </div>
          </div>

          {/* Progress Bar Card */}
          {(isDownloading || isReadyToInstall || isInstalling) && (
            <div className="p-4 rounded-xl bg-blue-950/20 border border-blue-800/40 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-blue-200 flex items-center gap-1.5">
                  {isInstalling ? (
                    "Launching installer & restarting..."
                  ) : isReadyToInstall ? (
                    "Download Complete! Ready to apply."
                  ) : progress.status === "verifying" ? (
                    "Verifying package checksum..."
                  ) : (
                    "Downloading update directly in app..."
                  )}
                </span>
                <span className="font-mono text-[var(--koda-text)] font-semibold">{pct}%</span>
              </div>

              <div className="h-2 w-full bg-[var(--koda-surface-alt)] rounded-full overflow-hidden p-0.5 border border-blue-950">
                <div
                  className="h-full bg-linear-to-r from-blue-500 to-emerald-400 rounded-full transition-all duration-200"
                  style={{ width: `${Math.max(5, pct)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[10px] text-[var(--koda-text-muted)]">
                <span>
                  {progress.downloaded > 0
                    ? `${formatFileSize(progress.downloaded)} of ${formatFileSize(progress.total || updateInfo.assetSize)}`
                    : updateInfo.assetFileName || "Downloading file..."}
                </span>
                <span>{isReadyToInstall ? "Verified" : "Direct in-app download"}</span>
              </div>
            </div>
          )}

          {/* Error message */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/20 border border-rose-800/40 text-rose-300 text-[11px]">
              <span className="material-symbols-outlined text-[16px] text-rose-400 shrink-0 mt-0.5">error</span>
              <div className="space-y-1">
                <span className="font-semibold text-rose-200">Update Error</span>
                <p className="text-[var(--koda-text-muted)] text-[10px] m-0">{errorMsg}</p>
                {updateInfo.downloadUrl && (
                  <button
                    type="button"
                    onClick={handleOpenInBrowser}
                    className="mt-1 p-0 border-0 bg-transparent text-[var(--koda-accent)] hover:text-[var(--koda-accent-hover)] text-[10px] underline underline-offset-2 cursor-pointer"
                  >
                    Try downloading in browser instead
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Platform note */}
          {!isDownloading && !isReadyToInstall && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--koda-bg)] border border-[var(--koda-border)] text-[var(--koda-text)]">
              <span className="material-symbols-outlined text-[16px] text-[var(--koda-accent)] shrink-0 mt-0.5">verified_user</span>
              <div className="text-[11px] leading-relaxed">
                <span className="font-semibold text-[var(--koda-text)]">
                  {getPlatformLabel(updateInfo.platformOS)}
                </span>
                <p className="text-[var(--koda-text-muted)] text-[10px] m-0 mt-0.5">
                  Update will be downloaded directly inside Koda Term and applied seamlessly without requiring browser intervention. If you choose <span className="text-[var(--koda-text)] font-medium">Update Later</span>, you can still view release details and install anytime in <span className="text-[var(--koda-accent)] font-medium">Settings → About</span>.
                </p>
              </div>
            </div>
          )}

          {/* Release notes */}
          {updateInfo.releaseNotes && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--koda-text-muted)] font-medium">
                <span>What&apos;s New in {latestVersionLabel}</span>
                {updateInfo.assetSize > 0 && (
                  <span className="text-[10px] text-[var(--koda-text-muted)] font-mono">
                    Size: {formatFileSize(updateInfo.assetSize)}
                  </span>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto rounded-xl bg-[var(--koda-surface-alt)] border border-[var(--koda-border)] p-3 text-[11px] text-[var(--koda-text)] whitespace-pre-wrap leading-relaxed select-text">
                {updateInfo.releaseNotes}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex h-14 items-center justify-end border-t border-[var(--koda-border)] px-6 bg-[var(--koda-bg)]">
          <div className="flex items-center gap-2.5">
            {isDownloading && (
              <button
                type="button"
                onClick={handleCancelDownload}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-transparent text-[var(--koda-text)] hover:bg-[var(--koda-elevated)] text-xs font-medium transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}

            {!isDownloading && !isInstalling && (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--koda-border-strong)] bg-transparent text-[var(--koda-text)] hover:bg-[var(--koda-elevated)] text-xs font-medium transition-colors cursor-pointer"
              >
                Update Later
              </button>
            )}

            {isReadyToInstall ? (
              <button
                type="button"
                onClick={handleApplyUpdate}
                disabled={isInstalling}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg border-0 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-emerald-600/20 transition-all cursor-pointer"
              >
                <span>{isInstalling ? "Applying..." : "Install & Restart"}</span>
              </button>
            ) : isDownloading ? (
              <button
                type="button"
                disabled
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg border-0 bg-[var(--koda-accent)]/60 text-white/80 text-xs font-semibold cursor-not-allowed"
              >
                <span>Downloading... ({pct}%)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartDownload}
                disabled={!updateInfo.downloadUrl}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg border-0 bg-[var(--koda-accent)] hover:bg-[var(--koda-accent-hover)] disabled:opacity-50 text-white text-xs font-semibold shadow-md shadow-blue-600/20 transition-all cursor-pointer"
              >
                <span>Update Now (In-App)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
