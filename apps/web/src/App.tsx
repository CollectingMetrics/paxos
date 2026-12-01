import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { Suspense, type ReactNode } from "react";
import { AuthProvider, RequireAuth } from "./lib/auth";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage, GuardianLivePage, IncidentDetailPage, NotFoundPage, ResponderShell } from "./routes";

/** Shown for the moment a route chunk downloads. Same bg as every page, so there's no flash. */
function RouteFallback() {
  return (
    <div className="flex h-dvh items-center justify-center bg-bg text-fg-muted" role="status" aria-live="polite">
      <span className="text-subhead">Loading…</span>
    </div>
  );
}

/** Outermost safety net: resets when the route changes. Responder routes get their own inside the shell. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<RouteFallback />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <RouteBoundary>
          <Routes>
            {/* No map landing page. Signed-in responders bounce on to /dashboard. */}
            <Route path="/" element={<Navigate to="/login" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route
              element={
                <RequireAuth>
                  <ResponderShell />
                </RequireAuth>
              }
            >
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/dashboard/incidents/:id" element={<IncidentDetailPage />} />
            </Route>
            <Route path="/t/:token" element={<GuardianLivePage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </RouteBoundary>
      </BrowserRouter>
    </AuthProvider>
  );
}
