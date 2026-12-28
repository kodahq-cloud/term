import { callService, eventsOn } from "./lib/wails";

const UPDATE = "github.com/kodahq-cloud/term/internal/update.Service";

export interface AppInfo {
  name: string;
  version: string;
  product: string;
  platformOS: string;
  arch: string;
  packageType: string;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseTitle: string;
  releaseNotes: string;
  downloadId: string;
  downloadUrl: string;
  assetFileName: string;
  assetSize: number;
  checksumSha256: string;
  publishedAt: string;
  platformOS: string;
  platformArch: string;
  packageType?: string;
}

export interface UpdateProgress {
  status: "idle" | "checking" | "downloading" | "verifying" | "installing" | "completed" | "error";
  downloaded: number;
  total: number;
  percent: number;
  error?: string;
}

export async function getAppInfo(): Promise<AppInfo> {
  return callService<AppInfo>(`${UPDATE}.GetAppInfo`);
}

export async function checkForUpdate(): Promise<UpdateInfo> {
  return callService<UpdateInfo>(`${UPDATE}.CheckForUpdate`);
}

export async function openDownloadURL(downloadId: string, downloadUrl: string): Promise<void> {
  await callService<void>(`${UPDATE}.OpenDownloadURL`, downloadId, downloadUrl);
}

export async function downloadAndStage(info: UpdateInfo): Promise<string> {
  return callService<string>(`${UPDATE}.DownloadAndStage`, info);
}

export async function applyUpdate(filePath: string): Promise<void> {
  await callService<void>(`${UPDATE}.ApplyUpdate`, filePath);
}

export async function downloadAndInstallUpdate(info: UpdateInfo): Promise<void> {
  const stagedPath = await downloadAndStage(info);
  await applyUpdate(stagedPath);
}

export async function cancelUpdateDownload(): Promise<void> {
  await callService<void>(`${UPDATE}.CancelDownload`);
}

export function onUpdateProgress(callback: (progress: UpdateProgress) => void): () => void {
  return eventsOn<UpdateProgress>("update:progress", callback);
}

const STARTUP_KEY = "koda_term_check_updates_startup";
const PERIODIC_KEY = "koda_term_check_updates_periodic";
export const UPDATE_PREFS_EVENT = "koda-term:update-prefs-changed";

export function getCheckUpdatesOnStartup(): boolean {
  try {
    return localStorage.getItem(STARTUP_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setCheckUpdatesOnStartup(enabled: boolean): void {
  try {
    localStorage.setItem(STARTUP_KEY, enabled ? "true" : "false");
    window.dispatchEvent(new Event(UPDATE_PREFS_EVENT));
  } catch {
    /* ignore */
  }
}

export function getCheckUpdatesPeriodically(): boolean {
  try {
    return localStorage.getItem(PERIODIC_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setCheckUpdatesPeriodically(enabled: boolean): void {
  try {
    localStorage.setItem(PERIODIC_KEY, enabled ? "true" : "false");
    window.dispatchEvent(new Event(UPDATE_PREFS_EVENT));
  } catch {
    /* ignore */
  }
}
