import { useState } from "react";
import { Button } from "../../../../core/ui";
import appIcon from "../assets/icon.png";
import { login, lastEmail, oauthLogin, register, resendOTP, verifyOTP } from "../auth";
import { useI18n } from "../i18n";
import type { Session } from "../types";
import RecoveryCodeModal from "./RecoveryCodeModal";
import TopBar from "./TopBar";
import { isMobile } from "./WindowControls";

interface Props {
  onSuccess: (s: Session) => void;
}

type AuthView = "login" | "register" | "otp";

function MailIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function EyeIcon({ off, size = 16 }: { off?: boolean; size?: number }) {
  return off ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function LoginIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <polyline points="10 17 15 12 10 7" />
      <line x1="15" y1="12" x2="3" y2="12" />
    </svg>
  );
}

function SpinnerIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="animate-spin" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

function GoogleLogo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
    </svg>
  );
}

function GitHubLogo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="shrink-0">
      <path fillRule="evenodd" clipRule="evenodd" d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

export default function Login({ onSuccess }: Props) {
  const { t } = useI18n();
  const [view, setView] = useState<AuthView>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(lastEmail);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | "github" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [pendingSession, setPendingSession] = useState<Session | null>(null);
  const busy = loading || oauthLoading !== null;

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return setError(t("auth.fillAllFields"));
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      onSuccess(await login(email, password));
    } catch (err) {
      const msg = typeof err === "string" ? err : (err as Error).message || t("auth.loginFailed");
      if (msg.toLowerCase().includes("not verified") || msg.toLowerCase().includes("verify")) {
        setView("otp");
        setInfo(t("auth.verifyEmailInfo"));
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const submitRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !password) {
      return setError(t("auth.fillAllFields"));
    }
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const user = await register(name.trim(), email.trim(), password);
      if (user?.recovery_code) {
        setRecoveryCode(user.recovery_code);
        setShowRecoveryModal(true);
      } else {
        setView("otp");
        setInfo(t("auth.accountCreatedInfo"));
      }
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error).message || t("auth.registrationFailed"));
    } finally {
      setLoading(false);
    }
  };

  const submitOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otp.trim()) return setError(t("auth.enterOtpError"));
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      await verifyOTP(email.trim(), otp.trim());
      if (password) {
        onSuccess(await login(email.trim(), password));
      } else {
        setView("login");
        setInfo(t("auth.emailVerifiedInfo"));
      }
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error).message || t("auth.otpFailed"));
    } finally {
      setLoading(false);
    }
  };

  const handleResendOTP = async () => {
    setError(null);
    setInfo(null);
    try {
      await resendOTP(email.trim());
      setInfo(t("auth.otpResentInfo"));
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error).message || t("auth.otpResendFailed"));
    }
  };

  const handleOAuth = async (provider: "google" | "github") => {
    setOauthLoading(provider);
    setError(null);
    setInfo(null);
    try {
      const s = await oauthLogin(provider);
      if (s.user?.recovery_code) {
        setEmail(s.user.email || email);
        setRecoveryCode(s.user.recovery_code);
        setPendingSession(s);
        setShowRecoveryModal(true);
      } else {
        onSuccess(s);
      }
    } catch (err) {
      setError(typeof err === "string" ? err : (err as Error).message || t("auth.oauthFailed", { provider }));
    } finally {
      setOauthLoading(null);
    }
  };

  return (
    <div className={isMobile ? "shell mobile" : "shell"}>
      {!isMobile && <TopBar session={null} onSearch={() => {}} onLogout={() => {}} />}
      <div className="relative flex-1 flex items-center justify-center p-4 bg-background text-foreground overflow-auto">
        <div
          className="fixed inset-0 pointer-events-none opacity-30 z-0"
          style={{ background: "radial-gradient(ellipse at center, color-mix(in srgb, var(--term-primary) 15%, transparent) 0%, var(--koda-bg) 70%)" }}
        />
        {view === "register" ? (
          <main className="relative z-1 w-full max-w-md bg-surface border border-border rounded-xl p-8 shadow-[0_25px_50px_-12px_rgba(0,0,0,0.35)] flex flex-col gap-2">
            <div className="flex flex-col items-center text-center mb-6">
              <img src={appIcon} alt="Koda Term" className="size-16 rounded-2xl object-contain mb-2 shadow-[0_10px_15px_-3px_rgba(0,0,0,0.35)]" />
              <div className="text-lg leading-6 font-semibold text-foreground mb-1">
                Koda <span className="text-primary font-bold">Term</span>
              </div>
              <p className="m-0 text-xs text-muted-foreground">{t("auth.createAccountSub")}</p>
            </div>

            {error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5 mb-4">{error}</div>}
            {info && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success mb-4">{info}</div>}

            <form onSubmit={submitRegister} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <label className="text-label leading-4 tracking-[0.02em] font-semibold text-foreground" htmlFor="reg-name">{t("auth.fullName")}</label>
                <input
                  id="reg-name"
                  className="w-full py-2 px-3 rounded border border-border bg-surface text-foreground text-ui font-sans outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-ring focus:shadow-none"
                  type="text"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="John Doe"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-label leading-4 tracking-[0.02em] font-semibold text-foreground" htmlFor="reg-email">{t("auth.emailAddress")}</label>
                <input
                  id="reg-email"
                  className="w-full py-2 px-3 rounded border border-border bg-surface text-foreground text-ui font-sans outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-ring focus:shadow-none"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="developer@example.com"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-label leading-4 tracking-[0.02em] font-semibold text-foreground" htmlFor="reg-password">{t("auth.password")}</label>
                <div className="relative w-full">
                  <input
                    id="reg-password"
                    className="w-full py-2 pl-3 pr-10 rounded border border-border bg-surface text-foreground text-ui font-sans outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-ring focus:shadow-none"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    className="absolute right-2 top-1/2 -translate-y-1/2 bg-transparent border-0 text-muted-foreground cursor-pointer p-1 flex items-center justify-center transition-colors hover:text-primary"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={t("auth.togglePassword")}
                  >
                    <EyeIcon off={showPassword} size={20} />
                  </button>
                </div>
              </div>

              <Button type="submit" className="w-full mt-2 h-10 rounded text-ui font-semibold" disabled={busy}>
                {loading ? <SpinnerIcon size={18} /> : <span>{t("auth.register")}</span>}
              </Button>
            </form>

            <div className="relative flex items-center justify-center my-3 before:content-[''] before:absolute before:inset-x-0 before:h-px before:bg-border/60">
              <span className="relative bg-surface px-2 text-label uppercase tracking-[0.05em] text-muted-foreground font-medium">{t("common.or")}</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="outline" className="h-9 rounded border-border bg-surface text-xs font-semibold" disabled={busy} onClick={() => handleOAuth("google")}>
                {oauthLoading === "google" ? (
                  <SpinnerIcon size={16} />
                ) : (
                  <>
                    <GoogleLogo size={16} />
                    <span>Google</span>
                  </>
                )}
              </Button>
              <Button variant="outline" className="h-9 rounded border-border bg-surface text-xs font-semibold" disabled={busy} onClick={() => handleOAuth("github")}>
                {oauthLoading === "github" ? (
                  <SpinnerIcon size={16} />
                ) : (
                  <>
                    <GitHubLogo size={16} />
                    <span>GitHub</span>
                  </>
                )}
              </Button>
            </div>

            <div className="mt-6 text-center text-xs text-muted-foreground">
              <span>{t("auth.alreadyHaveAccount")}</span>
              <button
                type="button"
                className="bg-transparent border-0 text-primary text-xs font-medium ml-1 p-0 cursor-pointer hover:underline"
                onClick={() => {
                  setError(null);
                  setInfo(null);
                  setView("login");
                }}
              >
                {t("auth.login")}
              </button>
            </div>
          </main>
        ) : (
        <main className="relative z-1 w-full max-w-100 px-3 flex flex-col">
          {/* Brand header outside the card (matching Koda API) */}
          <div className="flex flex-col items-center text-center mb-8">
            <img src={appIcon} alt="Koda Term" className="size-20 rounded-2xl object-contain mb-3 shadow-[0_20px_25px_-5px_rgba(0,0,0,0.4)]" />
            <h1 className="m-0 text-lg leading-6 font-semibold text-foreground">
              Koda <span className="text-primary font-bold">Term</span>
            </h1>
            <p className="m-0 mt-1 text-xs text-muted-foreground font-normal">
              {view === "otp"
                ? t("auth.verifyOtpSub", { email })
                : t("auth.tagline")}
            </p>
          </div>

          {/* Login / OTP Card */}
          <div className="bg-surface border border-border rounded-xl p-6 shadow-[0_25px_50px_-12px_rgba(0,0,0,0.35)]">
            {error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5 mb-4">{error}</div>}
            {info && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success mb-4">{info}</div>}

            {view === "otp" ? (
              <form onSubmit={submitOTP} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <label className="text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="otp">{t("auth.otpCode")}</label>
                  <div className="relative flex items-center">
                    <span className="absolute left-3 flex items-center text-muted-foreground pointer-events-none"><LockIcon /></span>
                    <input
                      id="otp"
                      className="w-full py-2 pl-9 pr-3 rounded border border-border bg-surface text-foreground text-ui font-mono outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-ring focus:shadow-[0_0_0_1px_var(--koda-accent)]"
                      type="text"
                      autoFocus
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      placeholder={t("auth.otpPlaceholder")}
                    />
                  </div>
                </div>
                <div className="flex justify-between items-center">
                  <button type="button" className="bg-transparent border-0 text-primary text-label font-semibold cursor-pointer p-0 hover:brightness-115 hover:underline" onClick={handleResendOTP}>
                    {t("auth.resendOtp")}
                  </button>
                  <button
                    type="button"
                    className="bg-transparent border-0 text-muted-foreground text-label font-semibold cursor-pointer p-0 hover:brightness-115 hover:underline"
                    onClick={() => {
                      setError(null);
                      setInfo(null);
                      setView("login");
                    }}
                  >
                    {t("auth.backToLogin")}
                  </button>
                </div>
                <Button type="submit" className="w-full h-9.5 rounded text-label tracking-[0.02em] font-semibold" disabled={busy}>
                  {loading ? t("auth.verifying") : t("auth.verifyContinue")}
                </Button>
              </form>
            ) : (
              <>
                <form onSubmit={submitLogin} className="flex flex-col gap-4">
                  <div className="flex flex-col gap-1">
                    <label className="text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="email">{t("auth.email")}</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3 flex items-center text-muted-foreground pointer-events-none"><MailIcon /></span>
                      <input
                        id="email"
                        className="w-full py-2 pl-9 pr-3 rounded border border-border bg-surface text-foreground text-ui font-mono outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-ring focus:shadow-[0_0_0_1px_var(--koda-accent)]"
                        type="email"
                        autoFocus
                        autoComplete="username"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="developer@company.com"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-label leading-4 tracking-[0.02em] font-semibold text-muted-foreground" htmlFor="password">{t("auth.password")}</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3 flex items-center text-muted-foreground pointer-events-none"><LockIcon /></span>
                      <input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full py-2 px-9 rounded border border-border bg-surface text-foreground text-ui font-mono outline-none transition-colors placeholder:text-muted-foreground/50 focus:border-ring focus:shadow-[0_0_0_1px_var(--koda-accent)]"
                      />
                      <button
                        type="button"
                        className="absolute right-3 flex items-center justify-center bg-transparent border-0 text-muted-foreground cursor-pointer p-0 rounded transition-colors hover:text-primary"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={t("auth.togglePassword")}
                      >
                        <EyeIcon off={showPassword} />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 mt-2">
                    <Button type="submit" className="w-full h-9.5 rounded text-label tracking-[0.02em] font-semibold" disabled={busy}>
                      {loading ? (
                        <SpinnerIcon size={16} />
                      ) : (
                        <>
                          <span>{t("auth.login")}</span>
                          <LoginIcon />
                        </>
                      )}
                    </Button>
                    <button
                      type="button"
                      className="w-full py-2.5 px-4 rounded border border-primary/40 bg-primary/10 text-primary text-label tracking-[0.02em] font-semibold flex items-center justify-center cursor-pointer transition-colors hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
                      disabled={busy}
                      onClick={() => {
                        setError(null);
                        setInfo(null);
                        setView("register");
                      }}
                    >
                      {t("auth.register")}
                    </button>
                  </div>
                </form>

                <div className="relative flex items-center justify-center my-4 before:content-[''] before:absolute before:inset-x-0 before:h-px before:bg-border/60">
                  <span className="relative bg-surface px-2 text-label uppercase tracking-[0.05em] text-muted-foreground font-medium">{t("common.or")}</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Button variant="outline" className="h-11 rounded-xl border-border bg-surface text-sm font-semibold" disabled={busy} onClick={() => handleOAuth("google")}>
                    {oauthLoading === "google" ? (
                      <SpinnerIcon size={18} />
                    ) : (
                      <>
                        <GoogleLogo />
                        <span>Google</span>
                      </>
                    )}
                  </Button>
                  <Button variant="outline" className="h-11 rounded-xl border-border bg-surface text-sm font-semibold" disabled={busy} onClick={() => handleOAuth("github")}>
                    {oauthLoading === "github" ? (
                      <SpinnerIcon size={18} />
                    ) : (
                      <>
                        <GitHubLogo />
                        <span>GitHub</span>
                      </>
                    )}
                  </Button>
                </div>
              </>
            )}
          </div>
        </main>
        )}
      </div>
      <RecoveryCodeModal
        isOpen={showRecoveryModal}
        email={pendingSession?.user.email || email.trim()}
        recoveryCode={recoveryCode}
        confirmLabel={pendingSession ? "Continue to Koda Term" : "Continue to Verify Email"}
        onConfirm={() => {
          setShowRecoveryModal(false);
          if (pendingSession) {
            const s = pendingSession;
            setPendingSession(null);
            onSuccess(s);
          } else {
            setView("otp");
            setInfo(t("auth.accountCreatedInfo"));
          }
        }}
      />
    </div>
  );
}
