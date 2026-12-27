import { useState } from "react";
import { Dialogs } from "@wailsio/runtime";
import { writeExportFile } from "../db";
import { Icon } from "./Icon";

interface RecoveryCodeModalProps {
  isOpen: boolean;
  email: string;
  recoveryCode: string;
  confirmLabel?: string;
  onConfirm: () => void;
}

export default function RecoveryCodeModal({
  isOpen,
  email,
  recoveryCode,
  confirmLabel = "Continue to Verify Email",
  onConfirm,
}: RecoveryCodeModalProps) {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  if (!isOpen) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(recoveryCode).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = async () => {
    setSaveError(null);
    setSaving(true);
    const content =
      `Koda Term Recovery Code\n` +
      `Account: ${email}\n` +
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
      setSavedPath(targetPath);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save recovery code file");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay rcm-overlay">
      <div className="modal rcm-modal" role="dialog" aria-modal="true">
        <div className="rcm-head">
          <span className="rcm-icon">
            <Icon name="shield" size={20} />
          </span>
          <div>
            <h2>Save Your Recovery Code</h2>
            <p className="rcm-sub">
              Your private encryption key is protected by this Recovery Code. Save it in a password manager or safe location.
            </p>
          </div>
        </div>

        <div className="rcm-code-card">
          <div className="rcm-label-row">
            <span className="rcm-label">Recovery Code</span>
            <button type="button" className="btn sm" onClick={handleCopy}>
              <Icon name="copy" size={12} /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <code className="mono rcm-code">{recoveryCode}</code>
        </div>

        <button
          type="button"
          className="btn rcm-download-btn"
          disabled={saving}
          onClick={() => void handleDownload()}
        >
          <Icon name="sftp" size={15} />
          <span>
            {saving
              ? "Saving koda_recovery_code.txt..."
              : savedPath
                ? "koda_recovery_code.txt Saved"
                : "Download koda_recovery_code.txt"}
          </span>
        </button>

        {savedPath && (
          <div className="ws-notice ws-notice-ok rcm-msg mono">Saved to: {savedPath}</div>
        )}
        {saveError && (
          <div className="error-box rcm-msg">{saveError}</div>
        )}

        <label className="rcm-ack">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>
            I have safely saved my Recovery Code and understand that Koda cannot recover it if lost.
          </span>
        </label>

        <div className="footer">
          <button
            type="button"
            className="btn btn-primary block"
            disabled={!acknowledged}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
