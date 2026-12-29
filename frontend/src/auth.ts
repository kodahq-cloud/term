import { callService } from "./lib/wails";
import type { Session, User } from "./types";

const AUTH = "github.com/kodahq-cloud/term/internal/auth.Service";
const EMAIL_KEY = "koda-term.last-email";

export const lastEmail = () => localStorage.getItem(EMAIL_KEY) ?? "";

/**
 * Sign-in is shared with Koda API / Koda DB through the OS keychain (handled
 * in Go). If one of them is already signed in, so is Koda Term.
 */
export async function restoreSession(): Promise<Session | null> {
  try {
    const u = await callService<User | null>(`${AUTH}.RestoreSession`);
    if (u) {
      localStorage.setItem(EMAIL_KEY, u.email);
      return { user: u };
    }
  } catch (e) {
    console.error(e);
  }
  return null;
}

export async function login(email: string, password: string): Promise<Session> {
  const user = await callService<User>(`${AUTH}.Login`, email, password);
  localStorage.setItem(EMAIL_KEY, user.email);
  return { user };
}

export async function register(name: string, email: string, password: string): Promise<User> {
  const user = await callService<User>(`${AUTH}.Register`, name, email, password);
  localStorage.setItem(EMAIL_KEY, user.email);
  return user;
}

export async function verifyOTP(email: string, otp: string): Promise<string> {
  return callService<string>(`${AUTH}.VerifyOTP`, email, otp);
}

export async function resendOTP(email: string): Promise<string> {
  return callService<string>(`${AUTH}.ResendOTP`, email);
}

export async function forgotPassword(email: string): Promise<void> {
  await callService<void>(`${AUTH}.ForgotPassword`, email);
}

export async function resetPassword(email: string, otp: string, newPassword: string): Promise<void> {
  await callService<void>(`${AUTH}.ResetPassword`, email, otp, newPassword);
}

type NativeGoogleWindow = Window & {
  wails?: {
    googleSignIn?: (callbackId: string, serverClientId: string) => void;
  };
  _kodaGoogleSignInCallback?: (callbackId: string, idToken: string | null, error: string | null) => void;
};

function requestNativeGoogleIdToken(serverClientId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const win = window as NativeGoogleWindow;
    const bridge = win.wails?.googleSignIn;
    if (!bridge) {
      reject(new Error("Native Google Sign-In bridge is unavailable."));
      return;
    }
    const callbackId = `gsignin_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const prev = win._kodaGoogleSignInCallback;
    const timer = window.setTimeout(() => {
      win._kodaGoogleSignInCallback = prev;
      reject(new Error("Google sign-in timed out."));
    }, 120_000);

    win._kodaGoogleSignInCallback = (id, idToken, error) => {
      if (id !== callbackId) {
        prev?.(id, idToken, error);
        return;
      }
      window.clearTimeout(timer);
      win._kodaGoogleSignInCallback = prev;
      if (error === "CANCELLED") {
        reject(new Error("Google sign-in cancelled."));
        return;
      }
      if (error || !idToken) {
        reject(new Error(error || "Failed to obtain Google ID token."));
        return;
      }
      resolve(idToken);
    };

    try {
      bridge.call(win.wails, callbackId, serverClientId);
    } catch (err) {
      window.clearTimeout(timer);
      win._kodaGoogleSignInCallback = prev;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function oauthLogin(provider: "google" | "github"): Promise<Session> {
  const win = window as NativeGoogleWindow;
  if (provider === "google" && typeof win.wails?.googleSignIn === "function") {
    const serverClientId = await callService<string>(`${AUTH}.GetGoogleWebClientID`);
    const idToken = await requestNativeGoogleIdToken(serverClientId);
    const user = await callService<User>(`${AUTH}.OAuthLoginWithIDToken`, "google", idToken);
    localStorage.setItem(EMAIL_KEY, user.email);
    return { user };
  }
  const user = await callService<User>(`${AUTH}.OAuthLogin`, provider);
  localStorage.setItem(EMAIL_KEY, user.email);
  return { user };
}

export async function logout(): Promise<void> {
  await callService<void>(`${AUTH}.Logout`).catch(console.error);
}

export interface UserSession {
  id: string;
  device_name: string;
  ip_address: string;
  user_agent: string;
  is_current: boolean;
  created_at: string;
  last_active_at: string;
}

export async function listSessions(): Promise<UserSession[]> {
  return callService<UserSession[]>(`${AUTH}.ListSessions`);
}

export async function revokeSession(sessionID: string): Promise<void> {
  await callService<void>(`${AUTH}.RevokeSession`, sessionID);
}

export async function revokeAllOtherSessions(): Promise<void> {
  await callService<void>(`${AUTH}.RevokeAllOtherSessions`);
}

export async function updateProfile(
  name: string,
  timezone = "",
  language = "",
  theme = "",
): Promise<User> {
  const user = await callService<User>(`${AUTH}.UpdateProfile`, name, timezone, language, theme);
  if (user?.email) localStorage.setItem(EMAIL_KEY, user.email);
  return user;
}

export async function requestChangeEmail(newEmail: string): Promise<void> {
  await callService<void>(`${AUTH}.RequestChangeEmail`, newEmail);
}

export async function verifyChangeEmail(newEmail: string, otp: string): Promise<User> {
  const user = await callService<User>(`${AUTH}.VerifyChangeEmail`, newEmail, otp);
  if (user?.email) localStorage.setItem(EMAIL_KEY, user.email);
  return user;
}

export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  await callService<void>(`${AUTH}.ChangePassword`, oldPassword, newPassword);
}

export interface OAuthIdentity {
  provider: string;
  provider_email: string;
  provider_username: string;
  created_at: string;
}

export interface LinkedIdentities {
  identities: OAuthIdentity[];
  has_password: boolean;
}

export async function listLinkedIdentities(): Promise<LinkedIdentities> {
  return callService<LinkedIdentities>(`${AUTH}.ListLinkedIdentities`);
}

export async function linkOAuthIdentity(provider: "google" | "github"): Promise<void> {
  await callService<void>(`${AUTH}.LinkOAuthIdentity`, provider);
}

export async function unlinkOAuthIdentity(provider: "google" | "github"): Promise<void> {
  await callService<void>(`${AUTH}.UnlinkOAuthIdentity`, provider);
}

export async function setPassword(newPassword: string): Promise<void> {
  await callService<void>(`${AUTH}.SetPassword`, newPassword);
}

export async function viewRecoveryCode(password: string): Promise<string> {
  return callService<string>(`${AUTH}.ViewRecoveryCode`, password);
}

export async function viewRecoveryCodeViaOAuth(provider: "google" | "github"): Promise<string> {
  return callService<string>(`${AUTH}.ViewRecoveryCodeViaOAuth`, provider);
}

export async function rotateRecoveryCode(): Promise<string> {
  return callService<string>(`${AUTH}.RotateRecoveryCode`);
}

export interface DeviceApprovalInfo {
  id: string;
  temp_public_key: string;
  device_name: string;
  status: string;
  encrypted_payload?: string;
  expires_at: string;
  created_at: string;
}

export async function startDeviceApproval(): Promise<DeviceApprovalInfo> {
  return callService<DeviceApprovalInfo>(`${AUTH}.StartDeviceApproval`);
}

export async function pollDeviceApproval(requestID: string): Promise<DeviceApprovalInfo> {
  return callService<DeviceApprovalInfo>(`${AUTH}.PollDeviceApproval`, requestID);
}

export async function listPendingDeviceApprovals(): Promise<DeviceApprovalInfo[]> {
  return callService<DeviceApprovalInfo[]>(`${AUTH}.ListPendingDeviceApprovals`);
}

export async function approveDeviceRequest(requestID: string, tempPublicKey: string): Promise<void> {
  await callService<void>(`${AUTH}.ApproveDeviceRequest`, requestID, tempPublicKey);
}

export async function rejectDeviceApproval(requestID: string): Promise<void> {
  await callService<void>(`${AUTH}.RejectDeviceApproval`, requestID);
}
