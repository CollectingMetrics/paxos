// Every route except /login is its own chunk, so the login page never downloads MapLibre,
// socket.io or the dashboard. `preload*` lets the login form start fetching the dashboard while signing in.
import { lazy } from "react";

const loadShell = () => import("./components/ResponderShell");
const loadDashboard = () => import("./pages/DashboardPage");

export const ResponderShell = lazy(() => loadShell().then((m) => ({ default: m.ResponderShell })));
export const DashboardPage = lazy(() => loadDashboard().then((m) => ({ default: m.DashboardPage })));
export const IncidentDetailPage = lazy(() =>
  import("./pages/IncidentDetailPage").then((m) => ({ default: m.IncidentDetailPage })),
);
export const GuardianLivePage = lazy(() =>
  import("./pages/GuardianLivePage").then((m) => ({ default: m.GuardianLivePage })),
);
export const NotFoundPage = lazy(() => import("./pages/NotFoundPage").then((m) => ({ default: m.NotFoundPage })));

/** Warm the responder chunks (called when the login form is submitted). Failures surface later, on navigation. */
export function preloadResponder() {
  void loadShell().catch(() => {});
  void loadDashboard().catch(() => {});
}
