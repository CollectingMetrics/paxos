import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { json, mockFetch } from "../test/fetch";
import { disconnectResponderSocket } from "../lib/socket";
import { AuthProvider } from "../lib/auth";
import { LoginPage } from "./LoginPage";

const RESPONDER = { id: "r1", role: "RESPONDER" as const, name: "Asha Responder", email: "responder@safetrack.local" };
const MOBILE_USER = { id: "u1", role: "USER" as const, name: "Priya Sharma", email: "priya@example.com" };

function renderLoginPage(initialRoute = "/login", locationState?: unknown) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[{ pathname: initialRoute, state: locationState }]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard" element={<div data-testid="dashboard-screen">Dashboard View</div>} />
          <Route
            path="/dashboard/incidents/inc-42"
            element={<div data-testid="incident-detail-screen">Incident Detail View</div>}
          />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

beforeEach(() => {
  disconnectResponderSocket();
  vi.resetModules();
  localStorage.clear();
});

describe("LoginPage", () => {
  it("renders login form with fields, labels, and submit button", async () => {
    mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { message: "No session" } });
      return undefined;
    });

    renderLoginPage();

    expect(await screen.findByRole("heading", { name: "Responder sign-in" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email or phone")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show" })).toBeInTheDocument();
  });

  it("toggles password field visibility between text and password", async () => {
    const user = userEvent.setup();
    mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { message: "No session" } });
      return undefined;
    });

    renderLoginPage();

    const passwordInput = await screen.findByLabelText("Password");
    const toggleBtn = screen.getByRole("button", { name: "Show" });

    expect(passwordInput).toHaveAttribute("type", "password");
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(toggleBtn);
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Hide" }));
    expect(passwordInput).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Show" })).toHaveAttribute("aria-pressed", "false");
  });

  it("submits valid credentials and redirects to dashboard", async () => {
    const user = userEvent.setup();
    const fetchSpy = mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { message: "No session" } });
      if (url.pathname === "/api/auth/login" && init.method === "POST") {
        return json(200, { token: "fake.jwt.token", user: RESPONDER });
      }
      return undefined;
    });

    renderLoginPage();

    const emailInput = await screen.findByLabelText("Email or phone");
    const passwordInput = screen.getByLabelText("Password");
    const submitBtn = screen.getByRole("button", { name: "Sign in" });

    await user.clear(emailInput);
    await user.type(emailInput, "responder@safetrack.local");
    await user.type(passwordInput, "correct-password");
    await user.click(submitBtn);

    expect(await screen.findByTestId("dashboard-screen")).toBeInTheDocument();

    const loginCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/auth/login"));
    expect(loginCall).toBeDefined();
    const init = loginCall![1] as RequestInit;
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({
      login: "responder@safetrack.local",
      password: "correct-password",
      web: true,
    });
    expect(localStorage.getItem("safetrack.session")).toBe("1");
  });

  it("redirects to original target path when 'from' state is provided", async () => {
    const user = userEvent.setup();
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { message: "No session" } });
      if (url.pathname === "/api/auth/login" && init.method === "POST") {
        return json(200, { token: "fake.jwt.token", user: RESPONDER });
      }
      return undefined;
    });

    renderLoginPage("/login", { from: { pathname: "/dashboard/incidents/inc-42" } });

    const emailInput = await screen.findByLabelText("Email or phone");
    const passwordInput = screen.getByLabelText("Password");
    const submitBtn = screen.getByRole("button", { name: "Sign in" });

    await user.clear(emailInput);
    await user.type(emailInput, "responder@safetrack.local");
    await user.type(passwordInput, "correct-password");
    await user.click(submitBtn);

    expect(await screen.findByTestId("incident-detail-screen")).toBeInTheDocument();
  });

  it("displays credential error on failed login and sets aria-invalid", async () => {
    const user = userEvent.setup();
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { message: "No session" } });
      if (url.pathname === "/api/auth/login" && init.method === "POST") {
        return json(401, { error: { message: "Invalid email or password" } });
      }
      return undefined;
    });

    renderLoginPage();

    const emailInput = await screen.findByLabelText("Email or phone");
    const passwordInput = screen.getByLabelText("Password");
    const submitBtn = screen.getByRole("button", { name: "Sign in" });

    await user.clear(emailInput);
    await user.type(emailInput, "wrong@safetrack.local");
    await user.type(passwordInput, "badpassword");
    await user.click(submitBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid email or password");
    expect(emailInput).toHaveAttribute("aria-invalid", "true");
    expect(passwordInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByTestId("dashboard-screen")).not.toBeInTheDocument();
  });

  it("rejects login and shows warning for mobile user accounts", async () => {
    const user = userEvent.setup();
    mockFetch((url, init) => {
      if (url.pathname === "/api/auth/me") return json(401, { error: { message: "No session" } });
      if (url.pathname === "/api/auth/login" && init.method === "POST") {
        return json(200, { token: "mobile.jwt", user: MOBILE_USER });
      }
      if (url.pathname === "/api/auth/logout") return json(200, { ok: true });
      return undefined;
    });

    renderLoginPage();

    const emailInput = await screen.findByLabelText("Email or phone");
    const passwordInput = screen.getByLabelText("Password");
    const submitBtn = screen.getByRole("button", { name: "Sign in" });

    await user.clear(emailInput);
    await user.type(emailInput, "priya@example.com");
    await user.type(passwordInput, "user-pw");
    await user.click(submitBtn);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This account is for mobile users. Please use the SafeTrack mobile app.");
    expect(screen.queryByTestId("dashboard-screen")).not.toBeInTheDocument();
  });

  it("immediately redirects if user is already authenticated", async () => {
    localStorage.setItem("safetrack.session", "1");
    mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return json(200, RESPONDER);
      if (url.pathname === "/api/auth/refresh") return json(200, { ok: true });
      return undefined;
    });

    renderLoginPage();

    expect(await screen.findByTestId("dashboard-screen")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Responder sign-in" })).not.toBeInTheDocument();
  });
});
