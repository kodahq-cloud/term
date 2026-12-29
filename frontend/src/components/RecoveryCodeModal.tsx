import { useState } from "react";
import { Dialogs } from "@wailsio/runtime";
import { Button, Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../../core/ui";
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
    <Dialog
      open={isOpen}
      onClose={() => {}}
      closeOnBackdrop={false}
      closeOnEscape={false}
      ariaLabel="Save Your Recovery Code"
      className="max-w-lg"
    >
      <DialogHeader className="items-start justify-start">
        <span className="size-10 rounded-[10px] inline-flex items-center justify-center shrink-0 bg-primary/16 text-primary">
          <Icon name="shield" size={20} />
        </span>
        <div>
          <DialogTitle>Save Your Recovery Code</DialogTitle>
          <DialogDescription>
            Your private encryption key is protected by this Recovery Code. Save it in a password manager or safe location.
          </DialogDescription>
        </div>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-3.5">
        <div className="py-3 px-3.5 rounded-[10px] bg-background border border-primary/35 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label font-bold uppercase tracking-[0.05em] text-muted-foreground">Recovery Code</span>
            <Button variant="secondary" size="sm" onClick={handleCopy}>
              <Icon name="copy" size={12} /> {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <code className="font-mono text-ui tracking-[0.04em] text-foreground break-all select-text">{recoveryCode}</code>
        </div>

        <Button
          variant="secondary"
          className="w-full"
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
        </Button>

        {savedPath && (
          <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success text-label m-0 break-words font-mono">Saved to: {savedPath}</div>
        )}
        {saveError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5 text-label m-0 break-words">{saveError}</div>
        )}

        <label className="flex items-start gap-2.5 text-xs text-muted-foreground leading-snug cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-primary cursor-pointer"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>
            I have safely saved my Recovery Code and understand that Koda cannot recover it if lost.
          </span>
        </label>
      </DialogBody>

      <DialogFooter>
        <Button
          className="w-full"
          disabled={!acknowledged}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
