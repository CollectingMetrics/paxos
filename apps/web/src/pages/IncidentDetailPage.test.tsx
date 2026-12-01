import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { json, mockFetch } from "../test/fetch";
import { lastSocket, socketIoMock, sockets } from "../test/fakeSocket";
import { disconnectResponderSocket } from "../lib/socket";
import { AuthProvider } from "../lib/auth";
import { ToastProvider } from "../components/ui/Toast";
import { IncidentDetailPage } from "./IncidentDetailPage";
import type { ResponderIncidentDetail } from "../lib/types";

vi.mock("socket.io-client", () => socketIoMock);
vi.mock("../components/LiveMap", () => ({ LiveMap: () => <div data-testid="map" /> }));

const RESPONDER = { id: "r1", role: "RESPONDER" as const, name: "Asha Responder", email: "responder@safetrack.local" };

function createIncident(overrides: Partial<ResponderIncidentDetail> = {}): ResponderIncidentDetail {
  return {
    id: "inc-101",
    status: "ACTIVE",
    trigger: "BUTTON",
    triggeredAt: new Date(Date.now() - 120_000).toISOString(),
    graceUntil: new Date(Date.now() - 110_000).toISOString(),
    activatedAt: new Date(Date.now() - 100_000).toISOString(),
    acknowledgedAt: null,
    resolvedAt: null,
    responderName: null,
    outcome: null,
    user: {
      id: "u-101",
      name: "Priya Sharma",
      phone: "+919876543210",
    },
    start: { lat: 12.9716, lng: 77.5946 },
    lastPosition: {
      lat: 12.972,
      lng: 77.595,
      accuracy: 8,
      battery: 65,
      recordedAt: new Date(Date.now() - 10_000).toISOString(),
    },
    unacknowledgedSeconds: 100,
    trail: [{ lat: 12.9716, lng: 77.5946, accuracy: null, recordedAt: new Date(Date.now() - 100_000).toISOString() }],
    events: [
      {
        id: 1,
        type: "CREATED",
        at: new Date(Date.now() - 120_000).toISOString(),
        actor: "USER",
        note: "BUTTON",
      },
      {
        id: 2,
        type: "ACTIVATED",
        at: new Date(Date.now() - 100_000).toISOString(),
        actor: "SYSTEM",
        note: null,
      },
    ],
    notifications: [
      {
        id: "n-1",
        guardianId: "g-1",
        channel: "TELEGRAM",
        guardianName: "Sunita Sharma",
        status: "SENT",
        sentAt: new Date(Date.now() - 90_000).toISOString(),
        attempts: 1,
        lastError: null,
      },
    ],
    ...overrides,
  };
}

function setupServer(incidentData: ResponderIncidentDetail) {
  let currentIncident = { ...incidentData };

  const fetchSpy = mockFetch((url, init) => {
    const method = init.method ?? "GET";
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") return json(200, RESPONDER);
    if (pathname === "/api/auth/refresh" && method === "POST") return json(200, { ok: true });

    if (pathname === `/api/responder/incidents/${currentIncident.id}` && method === "GET") {
      return json(200, currentIncident);
    }

    if (pathname === `/api/responder/incidents/${currentIncident.id}/ack` && method === "POST") {
      currentIncident = {
        ...currentIncident,
        status: "ACKNOWLEDGED",
        acknowledgedAt: new Date().toISOString(),
        responderName: RESPONDER.name,
        events: [
          ...currentIncident.events,
          {
            id: Date.now(),
            type: "ACKNOWLEDGED",
            at: new Date().toISOString(),
            actor: `RESPONDER:${RESPONDER.name}`,
            note: null,
          },
        ],
      };
      return json(200, currentIncident);
    }

    if (pathname === `/api/responder/incidents/${currentIncident.id}/enroute` && method === "POST") {
      currentIncident = {
        ...currentIncident,
        status: "EN_ROUTE",
        responderName: RESPONDER.name,
        events: [
          ...currentIncident.events,
          {
            id: Date.now(),
            type: "EN_ROUTE",
            at: new Date().toISOString(),
            actor: `RESPONDER:${RESPONDER.name}`,
            note: null,
          },
        ],
      };
      return json(200, currentIncident);
    }

    if (pathname === `/api/responder/incidents/${currentIncident.id}/resolve` && method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}"));
      currentIncident = {
        ...currentIncident,
        status: "RESOLVED",
        resolvedAt: new Date().toISOString(),
        outcome: body.outcome,
        responderName: RESPONDER.name,
        events: [
          ...currentIncident.events,
          {
            id: Date.now(),
            type: "RESOLVED",
            at: new Date().toISOString(),
            actor: `RESPONDER:${RESPONDER.name}`,
            note: `${body.outcome}${body.note ? ` — ${body.note}` : ""}`,
          },
        ],
      };
      return json(200, currentIncident);
    }

    if (pathname === `/api/responder/incidents/${currentIncident.id}/note` && method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}"));
      currentIncident = {
        ...currentIncident,
        events: [
          ...currentIncident.events,
          {
            id: Date.now(),
            type: "NOTE",
            at: new Date().toISOString(),
            actor: `RESPONDER:${RESPONDER.name}`,
            note: body.text,
          },
        ],
      };
      return json(200, currentIncident);
    }

    if (pathname === `/api/responder/incidents/${currentIncident.id}/notifications/n-failed/resend` && method === "POST") {
      return json(200, { ok: true });
    }

    return undefined;
  });

  return { fetchSpy, getCurrentIncident: () => currentIncident };
}

function renderDetailPage(incidentId = "inc-101") {
  localStorage.setItem("safetrack.session", "1");
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[`/dashboard/incidents/${incidentId}`]}>
        <ToastProvider>
          <Routes>
            <Route path="/dashboard/incidents/:id" element={<IncidentDetailPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    </AuthProvider>,
  );
}

beforeEach(() => {
  disconnectResponderSocket();
  vi.resetModules();
  sockets.length = 0;
  localStorage.clear();
});

describe("IncidentDetailPage", () => {
  it("renders incident header, victim info, call links, and map", async () => {
    const inc = createIncident();
    setupServer(inc);
    renderDetailPage();

    expect(await screen.findByRole("heading", { name: "Priya Sharma" })).toBeInTheDocument();
    expect(screen.getByText("+919876543210")).toBeInTheDocument();
    expect(screen.getByTestId("map")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Call 112/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=12.972000,77.595000",
    );
    expect(screen.getByText(/Sunita Sharma/i)).toBeInTheDocument();
    expect(screen.getByText(/Delivered/i)).toBeInTheDocument();
  });

  it("renders incident lifecycle timeline with multiple event types", async () => {
    const inc = createIncident({
      events: [
        { id: 1, type: "CREATED", at: new Date(Date.now() - 300_000).toISOString(), actor: "USER", note: "BUTTON" },
        { id: 2, type: "ACTIVATED", at: new Date(Date.now() - 250_000).toISOString(), actor: "SYSTEM", note: null },
        { id: 3, type: "ACKNOWLEDGED", at: new Date(Date.now() - 200_000).toISOString(), actor: "RESPONDER:Asha Responder", note: null },
        { id: 4, type: "EN_ROUTE", at: new Date(Date.now() - 150_000).toISOString(), actor: "RESPONDER:Asha Responder", note: null },
        { id: 5, type: "NOTE", at: new Date(Date.now() - 100_000).toISOString(), actor: "RESPONDER:Asha Responder", note: "ETA 4 minutes. In contact with guardian." },
      ],
    });
    setupServer(inc);
    renderDetailPage();

    expect(await screen.findByText(/SOS sent from/i)).toBeInTheDocument();
    expect(screen.getByText("Responders alerted")).toBeInTheDocument();
    expect(screen.getByText("You acknowledged")).toBeInTheDocument();
    expect(screen.getByText("You are on the way")).toBeInTheDocument();
    expect(screen.getByText("You added a note")).toBeInTheDocument();
    expect(screen.getByText("ETA 4 minutes. In contact with guardian.")).toBeInTheDocument();
  });

  it("handles Acknowledge button click, updates status and shows toast", async () => {
    const user = userEvent.setup();
    const inc = createIncident({ status: "ACTIVE" });
    const { fetchSpy } = setupServer(inc);
    renderDetailPage();

    const ackButtons = await screen.findAllByRole("button", { name: "Acknowledge" });
    expect(ackButtons.length).toBeGreaterThan(0);

    await user.click(ackButtons[0]!);

    await waitFor(() => {
      const ackCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/ack"));
      expect(ackCall).toBeDefined();
    });

    expect((await screen.findAllByText("Acknowledged")).length).toBeGreaterThan(0);
    expect((await screen.findAllByRole("button", { name: "Mark en route" })).length).toBeGreaterThan(0);
  });

  it("handles Mark en route button click and advances state", async () => {
    const user = userEvent.setup();
    const inc = createIncident({ status: "ACKNOWLEDGED", responderName: "Asha Responder" });
    const { fetchSpy } = setupServer(inc);
    renderDetailPage();

    const enrouteButtons = await screen.findAllByRole("button", { name: "Mark en route" });
    expect(enrouteButtons.length).toBeGreaterThan(0);

    await user.click(enrouteButtons[0]!);

    await waitFor(() => {
      const enrouteCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/enroute"));
      expect(enrouteCall).toBeDefined();
    });

    expect(await screen.findByText("Marked en route")).toBeInTheDocument();
    expect((await screen.findAllByRole("button", { name: "Resolve…" })).length).toBeGreaterThan(0);
  });

  it("opens Resolve modal, selects outcome, enters note, and submits resolution", async () => {
    const user = userEvent.setup();
    const inc = createIncident({ status: "EN_ROUTE", responderName: "Asha Responder" });
    const { fetchSpy } = setupServer(inc);
    renderDetailPage();

    const resolveButtons = await screen.findAllByRole("button", { name: "Resolve…" });
    await user.click(resolveButtons[0]!);

    expect(await screen.findByRole("heading", { name: "Resolve this alert" })).toBeInTheDocument();
    expect(screen.getByText("This ends live tracking for her guardians.")).toBeInTheDocument();

    // Outcomes are available as radio options
    expect(screen.getByText("Confirmed safe")).toBeInTheDocument();
    const accidentalRadio = screen.getByLabelText(/Accidental trigger/i);
    await user.click(accidentalRadio);

    const noteInput = screen.getByLabelText(/Closing note/i);
    await user.type(noteInput, "Victim phoned in to confirm pocket press.");

    const submitBtn = screen.getByRole("button", { name: "Resolve alert" });
    await user.click(submitBtn);

    await waitFor(() => {
      const resolveCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/resolve"));
      expect(resolveCall).toBeDefined();
      const body = JSON.parse(String(resolveCall![1]?.body));
      expect(body.outcome).toBe("FALSE_ALARM");
      expect(body.note).toBe("Victim phoned in to confirm pocket press.");
    });

    expect(await screen.findByText("Alert resolved")).toBeInTheDocument();
    expect((await screen.findAllByText("Accidental trigger")).length).toBeGreaterThan(0);
    expect(screen.getByText(/This alert is closed/i)).toBeInTheDocument();
  });

  it("submits a note and displays it in the timeline", async () => {
    const user = userEvent.setup();
    const inc = createIncident();
    const { fetchSpy } = setupServer(inc);
    renderDetailPage();

    const noteInput = await screen.findByPlaceholderText(/Add a note \(ETA, what you heard…\)/i);
    const sendBtn = screen.getByRole("button", { name: "Add note" });
    expect(sendBtn).toBeDisabled();

    await user.type(noteInput, "Backup responder dispatched to location.");
    expect(sendBtn).not.toBeDisabled();
    await user.click(sendBtn);

    await waitFor(() => {
      const noteCall = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/note"));
      expect(noteCall).toBeDefined();
      const body = JSON.parse(String(noteCall![1]?.body));
      expect(body.text).toBe("Backup responder dispatched to location.");
    });

    expect(noteInput).toHaveValue("");
    expect(await screen.findByText("Note added")).toBeInTheDocument();
    expect(await screen.findByText("Backup responder dispatched to location.")).toBeInTheDocument();
  });

  it("shows Re-send button on failed guardian notification and triggers resend", async () => {
    const user = userEvent.setup();
    const inc = createIncident({
      notifications: [
        {
          id: "n-failed",
          guardianId: "g-failed",
          channel: "TELEGRAM",
          guardianName: "Sunita Sharma",
          status: "FAILED",
          sentAt: new Date().toISOString(),
          attempts: 2,
          lastError: "Network timeout",
        },
      ],
    });
    const { fetchSpy } = setupServer(inc);
    renderDetailPage();

    const resendBtn = await screen.findByRole("button", { name: "Re-send" });
    await user.click(resendBtn);

    await waitFor(() => {
      const resendCall = fetchSpy.mock.calls.find(([u]) => String(u).includes("/notifications/n-failed/resend"));
      expect(resendCall).toBeDefined();
    });

    expect(await screen.findByText("Alert re-sent")).toBeInTheDocument();
  });

  it("handles real-time socket events: incident:update and location", async () => {
    const inc = createIncident({ status: "ACTIVE" });
    setupServer(inc);
    renderDetailPage();

    await screen.findByRole("heading", { name: "Priya Sharma" });
    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = lastSocket();

    // Verify join room was emitted
    expect(socket.handlers.has("incident:update")).toBe(true);

    // Server emits an update to ACKNOWLEDGED
    socket.serverEmit("incident:update", {
      id: "inc-101",
      status: "ACKNOWLEDGED",
      lastEvent: {
        id: 10,
        type: "ACKNOWLEDGED",
        at: new Date().toISOString(),
        actor: "RESPONDER:Meera Responder",
        note: null,
      },
    });

    // Update reflects in UI
    expect((await screen.findAllByText(/Acknowledged/i)).length).toBeGreaterThan(0);

    // Server emits a new location
    socket.serverEmit("location", {
      userId: "u-101",
      lat: 12.9811,
      lng: 77.6012,
      accuracy: 5,
      battery: 42,
      recordedAt: new Date().toISOString(),
    });

    // Battery update displays
    expect(await screen.findByText("42%")).toBeInTheDocument();
  });

  it("shows the not-available state for a 404 (e.g. cancelled during the grace countdown)", async () => {
    mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return json(200, RESPONDER);
      if (url.pathname.startsWith("/api/responder/incidents/")) return json(404, { error: { message: "Not found" } });
      return undefined;
    });

    renderDetailPage("inc-unknown");
    expect(await screen.findByText("This alert isn't available")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to alerts" })).toBeInTheDocument();
  });

  it("displays error empty state when incident fetch fails", async () => {
    mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return json(200, RESPONDER);
      if (url.pathname.startsWith("/api/responder/incidents/")) return json(500, { error: { message: "Server error" } });
      return undefined;
    });

    renderDetailPage("inc-unknown");
    expect(await screen.findByText("Couldn't open this alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to alerts" })).toBeInTheDocument();
  });

  // No preselected outcome; Resolve stays disabled until the responder makes a deliberate choice.
  it("requires an explicit outcome before the alert can be resolved", async () => {
    const user = userEvent.setup();
    const { fetchSpy } = setupServer(createIncident({ status: "EN_ROUTE", responderName: "Asha Responder" }));
    renderDetailPage();

    await user.click((await screen.findAllByRole("button", { name: "Resolve…" }))[0]!);
    await screen.findByRole("heading", { name: "Resolve this alert" });

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);
    radios.forEach((r) => expect(r).not.toBeChecked());
    const submit = screen.getByRole("button", { name: "Resolve alert" });
    expect(submit).toBeDisabled();

    // Enter on the dialog does nothing without a choice.
    await user.keyboard("{Enter}");
    expect(fetchSpy.mock.calls.some(([u]) => String(u).endsWith("/resolve"))).toBe(false);

    await user.click(screen.getByLabelText(/Assisted on scene/i));
    expect(submit).toBeEnabled();
  });

  // A passive tab refetches when the status changes elsewhere, so ack time and outcome aren't stale.
  it("refetches the detail when another tab changes the status (ack time, outcome)", async () => {
    const acknowledgedAt = new Date(Date.now() - 58_000).toISOString(); // 42 s after activation
    let served = createIncident({ status: "ACTIVE" });
    const fetchSpy = mockFetch((url) => {
      if (url.pathname === "/api/auth/me") return json(200, RESPONDER);
      if (url.pathname === "/api/responder/incidents/inc-101") return json(200, served);
      return undefined;
    });
    renderDetailPage();
    await screen.findByRole("heading", { name: "Priya Sharma" });
    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const detailGets = () => fetchSpy.mock.calls.filter(([u]) => String(u).endsWith("/responder/incidents/inc-101")).length;
    const before = detailGets();

    // Another responder acknowledges in a different tab: the server now has acknowledgedAt + responderName.
    served = { ...served, status: "ACKNOWLEDGED", acknowledgedAt, responderName: "Meera Responder" };
    lastSocket().serverEmit("incident:update", {
      id: "inc-101",
      status: "ACKNOWLEDGED",
      lastEvent: { id: 11, type: "ACKNOWLEDGED", at: acknowledgedAt, actor: "RESPONDER:Meera Responder", note: null },
    });
    expect(await screen.findByText("Meera Responder acknowledged after 0:42")).toBeInTheDocument();
    expect(detailGets()).toBeGreaterThan(before);

    //...and resolves it: the outcome appears without a reload.
    served = { ...served, status: "RESOLVED", outcome: "ASSISTED", resolvedAt: new Date().toISOString() };
    lastSocket().serverEmit("incident:update", {
      id: "inc-101",
      status: "RESOLVED",
      lastEvent: { id: 12, type: "RESOLVED", at: new Date().toISOString(), actor: "RESPONDER:Meera Responder", note: "ASSISTED" },
    });
    expect(await screen.findByText("Resolved: assisted on scene")).toBeInTheDocument();
  });
});
