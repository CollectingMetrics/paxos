import { useId, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useAuth } from "../lib/auth";
import { Button } from "../components/ui/Button";
import { Banner } from "../components/ui/Feedback";
import { Wordmark } from "../components/ui/Wordmark";
import { Beacon } from "../components/ui/Beacon";
import { WarningIcon } from "../components/ui/IconCore";
import { preloadResponder } from "../routes";

// No password literal in the bundle. Dev only pre-fills the seeded responder's email;
// the password comes from apps/api/.env (SEED_RESPONDER_PASSWORD) and is typed by hand.
const SEED_EMAIL = "responder@safetrack.local";

const SESSION_ENDED_TEXT: Record<string, string> = {
  TOKEN_EXPIRED: "Your session expired. Sign in again to keep receiving alerts.",
  TOKEN_REVOKED: "You were signed out on this device. Sign in again.",
  UNAUTHORIZED: "Your session ended. Sign in again.",
};

const INPUT =
  "h-12 w-full rounded-control border border-line-strong bg-surface-raised px-4 text-body text-fg " +
  "placeholder:text-fg-subtle transition-colors duration-[120ms] hover:border-fg-subtle " +
  "focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent " +
  "aria-[invalid=true]:border-warning";

export function LoginPage() {
  const [loginInput, setLoginInput] = useState(import.meta.env.DEV ? SEED_EMAIL : "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { user, login, sessionEnded } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
  const returnTo = from && from.startsWith("/dashboard") ? from : "/dashboard";
  const loginId = useId();
  const passwordId = useId();
  const errorId = useId();

  if (user) return <Navigate to={returnTo} replace />;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    preloadResponder();
    try {
      await login(loginInput.trim(), password);
      navigate(returnTo, { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : "That email or password isn't right.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-dvh bg-bg text-fg lg:grid-cols-[minmax(480px,5fr)_7fr]">
      <div className="flex min-h-dvh flex-col px-6 py-6 sm:px-10 lg:px-14">
        <Wordmark />

        <main className="flex w-full max-w-[400px] flex-1 flex-col justify-center py-12">
          <h1 className="font-display text-display text-fg">Responder sign-in</h1>
          <p className="mt-3 text-body text-fg-muted">
            New SOS alerts arrive here with sound and her live location.
          </p>

          {sessionEnded && (
            <Banner tone="warning" role="status" className="mt-8">
              {SESSION_ENDED_TEXT[sessionEnded] ?? SESSION_ENDED_TEXT.UNAUTHORIZED}
            </Banner>
          )}

          <form onSubmit={handleSubmit} className="mt-10 space-y-5" noValidate>
            <div>
              <label htmlFor={loginId} className="mb-2 block text-footnote text-fg-muted">
                Email or phone
              </label>
              <input
                id={loginId}
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={loginInput}
                onChange={(e) => setLoginInput(e.target.value)}
                required
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                className={INPUT}
                placeholder="name@example.com"
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <label htmlFor={passwordId} className="text-footnote text-fg-muted">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-controls={passwordId}
                  aria-pressed={showPassword}
                  className="rounded-xs px-1 text-footnote text-accent hover:underline"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <input
                id={passwordId}
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                className={INPUT}
              />
            </div>

            {/* Beacon red is never for form errors. Neutral text + amber icon. */}
            {error && (
              <p id={errorId} role="alert" className="flex items-start gap-2 text-subhead text-fg">
                <WarningIcon size={18} className="mt-px shrink-0 text-warning" />
                {error}
              </p>
            )}

            <Button type="submit" size="lg" block busy={loading} busyLabel="Signing in…" className="!mt-8">
              Sign in
            </Button>
          </form>
        </main>

        {import.meta.env.DEV ? (
          <div className="flex max-w-[400px] items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-footnote font-normal text-fg-subtle">
              Dev: the password is SEED_RESPONDER_PASSWORD in apps/api/.env
            </p>
            <Button variant="ghost" size="sm" onClick={() => setLoginInput(SEED_EMAIL)}>
              Use dev account
            </Button>
          </div>
        ) : (
          <p className="text-footnote font-normal text-fg-subtle">For the SafeTrack response team.</p>
        )}
      </div>

      <LoginHero />
    </div>
  );
}

/**
 * The quiet "lit doorway" panel (≥ 1024 px): one static red Beacon at low alpha, low on the panel, and a
 * single sentence about what this screen is for. Decorative except for the sentence.
 */
function LoginHero() {
  return (
    <aside className="relative hidden overflow-hidden border-l border-line bg-surface lg:block">
      <div aria-hidden className="absolute top-[40%] left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-70">
        <Beacon tone="sos" core={260} hollow glow />
      </div>
      <div aria-hidden className="absolute top-[40%] left-1/2 -translate-x-1/2 -translate-y-1/2">
        <Beacon tone="sos" core={22} glow={false} />
      </div>
      <div className="absolute inset-x-14 bottom-14 max-w-[460px]">
        <p className="font-display text-title1 text-fg">Someone is holding SOS. You are the person who answers.</p>
        <p className="mt-3 text-body text-fg-muted">
          Acknowledge, head out, resolve. Her guardians see each step as it happens.
        </p>
      </div>
    </aside>
  );
}
