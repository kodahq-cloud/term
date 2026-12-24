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

export async function oauthLogin(provider: "google" | "github"): Promise<Session> {
  const user = await callService<User>(`${AUTH}.OAuthLogin`, provider);
  localStorage.setItem(EMAIL_KEY, user.email);
  return { user };
}

export async function logout(): Promise<void> {
  await callService<void>(`${AUTH}.Logout`).catch(console.error);
}
