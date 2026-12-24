import { useState } from "react";
import appIcon from "../assets/icon.png";
import { login, lastEmail, oauthLogin } from "../auth";
import type { Session } from "../types";
import TopBar from "./TopBar";

interface Props {
  onSuccess: (s: Session) => void;
}

function GoogleLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
    </svg>
  );
}

function GitHubLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" clipRule="evenodd" d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

export default function Login({ onSuccess }: Props) {
  const [email, setEmail] = useState(lastEmail);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | "github" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = loading || oauthLoading !== null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return setError("Please fill in all fields.");
    setLoading(true);
    setError(null);
    try {
      onSuccess(await login(email, password));
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error).message || "Login failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: "google" | "github") => {
    setOauthLoading(provider);
    setError(null);
    try {
      onSuccess(await oauthLogin(provider));
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error).message || `Failed to sign in with ${provider}.`);
    } finally {
      setOauthLoading(null);
    }
  };

  return (
    <div className="shell">
      <TopBar session={null} onSearch={() => {}} onLogout={() => {}} />
      <div className="login-page">
        <main className="login-card">
          <div className="login-brand">
            <img src={appIcon} alt="Koda Term" />
            <h1>
              Koda <b>Term</b>
            </h1>
            <p className="muted">Sign in to your workspace</p>
          </div>

          <form onSubmit={submit}>
            <div className="field">
              <label>Email</label>
              <input type="email" autoFocus autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
            </div>
            <div className="field">
              <label>Password</label>
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
            {error && <div className="error-box">{error}</div>}
            <button type="submit" className="btn primary block" disabled={busy}>
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div className="or"><span>or continue with</span></div>
          <div className="oauth-row">
            <button type="button" className="btn block" disabled={busy} onClick={() => handleOAuth("google")}>
              <GoogleLogo /> {oauthLoading === "google" ? "Waiting…" : "Google"}
            </button>
            <button type="button" className="btn block" disabled={busy} onClick={() => handleOAuth("github")}>
              <GitHubLogo /> {oauthLoading === "github" ? "Waiting…" : "GitHub"}
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}
