import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { json, mockFetch } from "../test/fetch";
import { lastSocket, socketIoMock, sockets } from "../test/fakeSocket";
import { disconnectResponderSocket } from "../lib/socket";
import { AuthProvider } from "../lib/auth";
import { ToastProvider } from "../components/ui/Toast";
import { DashboardPage } from "./DashboardPage";
import type { ResponderIncidentListItem } from "../lib/types";

vi.mock("socket.io-client", () => socketIoMock);
vi.mock("../components/LiveMap", () => ({
  LiveMap: ({ markers }: { markers?: unknown[] }) => (
    <div data-testid="map" data-markers-count={markers?.length ?? 0} />
  ),
}));

const RESPONDER = { id: "r1", role: "RESPONDER" as const, name: "Asha Responder", email: "responder@safetrack.local" };

function createIncidentItem(id: string, name: string, overrides: Partial<ResponderIncidentListItem> = {}): ResponderIncidentListItem {
  return {
    id,
    status: "ACTIVE",
    trigger: "BUTTON",
    triggeredAt: new Date(Date.now() - 30_000).toISOString(),
    graceUntil: new Date(Date.now() - 25_000).toISOString(),
    activatedAt: new Date(Date.now() - 20_000).toISOString(),
    acknowledgedAt: null,
    resolvedAt: null,
    responderName: null,
    outcome: null,
    user: { id: `u-${id}`, name, phone: "+919876543210" },
    start: { lat: 12.9716, lng: 77.5946 },
    lastPosition: {
      lat: 12.9716,
      lng: 77.5946,
      battery: 85,
      accuracy: 10,
      recordedAt: new Date(Date.now() - 5_000).toISOString(),
    },
    unacknowledgedSeconds: 20,
    ...overrides,
  };
}

function setupDashboardServer(openIncidents: ResponderIncidentListItem[], closedIncidents: ResponderIncidentListItem[] = []) {
  let open = [...openIncidents];
  let closed = [...closedIncidents];

  const fetchSpy = mockFetch((url, init) => {
    const method = init.method ?? "GET";
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") return json(200, RESPONDER);
    if (pathname === "/api/auth/refresh" && method === "POST") return json(200, { ok: true });

    if (pathname === "/api/responder/incidents") {
      const scope = url.searchParams.get("scope");
      if (scope === "closed") return json(200, closed);
      return json(200, open);
    }

    if (pathname.startsWith("/api/responder/incidents/") && pathname.endsWith("/ack") && method === "POST") {
      const id = pathname.split("/")[4];
      open = open.map((i) =>
        i.id === id ? { ...i, status: "ACKNOWLEDGED", responderName: RESPONDER.name, unacknowledgedSeconds: null } : i,
      );
      return json(200, { ok: true });
    }

    return undefined;
  });

  return { fetchSpy, getOpen: () => open, getClosed: () => closed };
}

function renderDashboard() {
  localStorage.setItem("safetrack.session", "1");
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <ToastProvider>
          <Routes>
            <Route path="/dashboard" element={<DashboardPage />} />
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

describe("DashboardPage", () => {
  it("renders incident queue in severity order with counts and map markers", async () => {
    const incActive = createIncidentItem("inc-1", "Priya Sharma", {
      status: "ACTIVE",
      activatedAt: new Date(Date.now() - 20_000).toISOString(),
    });
    const incAck = createIncidentItem("inc-2", "Meera Rao", {
      status: "ACKNOWLEDGED",
      responderName: "Asha Responder",
      unacknowledgedSeconds: null,
      activatedAt: new Date(Date.now() - 40_000).toISOString(),
    });
    const incEnRoute = createIncidentItem("inc-3", "Ananya Sen", {
      status: "EN_ROUTE",
      responderName: "Asha Responder",
      unacknowledgedSeconds: null,
      activatedAt: new Date(Date.now() - 60_000).toISOString(),
    });

    setupDashboardServer([incEnRoute, incActive, incAck]);
    renderDashboard();

    // Verify all rows appear
    expect(await screen.findByText("Priya Sharma")).toBeInTheDocument();
    expect(screen.getByText("Meera Rao")).toBeInTheDocument();
    expect(screen.getByText("Ananya Sen")).toBeInTheDocument();

    // Live counters in the header (dot + count + label, one per open status)
    expect(screen.getByLabelText("1 active")).toBeInTheDocument();
    expect(screen.getByLabelText("1 acknowledged")).toBeInTheDocument();
    expect(screen.getByLabelText("1 en route")).toBeInTheDocument();

    // Check severity order: ACTIVE (Priya) comes before ACKNOWLEDGED (Meera), which comes before EN_ROUTE (Ananya)
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent("Priya Sharma");
    expect(cards[1]).toHaveTextContent("Meera Rao");
    expect(cards[2]).toHaveTextContent("Ananya Sen");

    // Check map markers count
    const map = screen.getByTestId("map");
    expect(map).toHaveAttribute("data-markers-count", "3");
  });

  it("shows empty state when no open alerts exist", async () => {
    setupDashboardServer([]);
    renderDashboard();

    expect(await screen.findByText("No open alerts")).toBeInTheDocument();
    expect(screen.getByText("New SOS alerts appear here, with sound.")).toBeInTheDocument();
  });

  it("switches to Closed scope tab and shows closed alerts", async () => {
    const user = userEvent.setup();
    const closed = [
      createIncidentItem("inc-closed-1", "Kavita Nair", {
        status: "RESOLVED",
        outcome: "SAFE",
        resolvedAt: new Date(Date.now() - 100_000).toISOString(),
      }),
    ];

    setupDashboardServer([], closed);
    renderDashboard();

    expect(await screen.findByText("No open alerts")).toBeInTheDocument();

    // Open/Closed is a segmented radiogroup.
    const closedTab = screen.getByRole("radio", { name: /Closed/i });
    await user.click(closedTab);

    expect(await screen.findByText("Kavita Nair")).toBeInTheDocument();
    expect(screen.getByText("Confirmed safe")).toBeInTheDocument();
  });

  it("escalates urgency badge when unacknowledged for >60s and >120s", async () => {
    // Normal unacknowledged (<60s)
    const fresh = createIncidentItem("inc-fresh", "Fresh Alert", {
      status: "ACTIVE",
      unacknowledgedSeconds: 15,
    });
    // Overdue (>60s)
    const overdue = createIncidentItem("inc-overdue", "Overdue Alert", {
      status: "ACTIVE",
      unacknowledgedSeconds: 75,
    });
    // Escalated (>120s)
    const escalated = createIncidentItem("inc-escalated", "Escalated Alert", {
      status: "ACTIVE",
      unacknowledgedSeconds: 135,
    });

    setupDashboardServer([fresh, overdue, escalated]);
    renderDashboard();

    expect(await screen.findByText("Fresh Alert")).toBeInTheDocument();
    expect(screen.getByText("Overdue Alert")).toBeInTheDocument();
    expect(screen.getByText("Escalated Alert")).toBeInTheDocument();

    // Escalated text appears for the >120s incident
    expect(screen.getByText("Not acknowledged for over 2 min: escalated.")).toBeInTheDocument();

    // Beacon AlertRow: urgency is carried by the rail + red timer (no whole-row tint), exposed as data-urgency.
    expect(screen.getByText("Fresh Alert").closest("article")).toHaveAttribute("data-urgency", "normal");
    expect(screen.getByText("Overdue Alert").closest("article")).toHaveAttribute("data-urgency", "overdue");
    expect(screen.getByText("Escalated Alert").closest("article")).toHaveAttribute("data-urgency", "escalated");
  });

  it("filters alerts by user name, phone number, and status via search filter", async () => {
    const user = userEvent.setup();
    const inc1 = createIncidentItem("inc-1", "Priya Sharma", {
      status: "ACTIVE",
      user: { id: "u-1", name: "Priya Sharma", phone: "+919876543210" },
    });
    const inc2 = createIncidentItem("inc-2", "Meera Rao", {
      status: "ACKNOWLEDGED",
      user: { id: "u-2", name: "Meera Rao", phone: "+919000000202" },
    });
    const inc3 = createIncidentItem("inc-3", "Ananya Sen", {
      status: "EN_ROUTE",
      user: { id: "u-3", name: "Ananya Sen", phone: "+919844455566" },
    });

    setupDashboardServer([inc1, inc2, inc3]);
    renderDashboard();

    expect(await screen.findByText("Priya Sharma")).toBeInTheDocument();
    expect(screen.getByText("Meera Rao")).toBeInTheDocument();
    expect(screen.getByText("Ananya Sen")).toBeInTheDocument();

    const searchInput = screen.getByRole("searchbox", { name: "Filter alerts" });
    expect(searchInput).toBeInTheDocument();

    // 1. Search by name: "Priya"
    await user.type(searchInput, "Priya");
    expect(screen.getByText("Priya Sharma")).toBeInTheDocument();
    expect(screen.queryByText("Meera Rao")).not.toBeInTheDocument();
    expect(screen.queryByText("Ananya Sen")).not.toBeInTheDocument();
    expect(screen.getByTestId("map")).toHaveAttribute("data-markers-count", "1");

    // Clear search using clear button
    const clearBtn = screen.getByRole("button", { name: "Clear filter" });
    await user.click(clearBtn);
    expect(screen.getByText("Priya Sharma")).toBeInTheDocument();
    expect(screen.getByText("Meera Rao")).toBeInTheDocument();
    expect(screen.getByText("Ananya Sen")).toBeInTheDocument();
    expect(screen.getByTestId("map")).toHaveAttribute("data-markers-count", "3");

    // 2. Search by phone: "+9190000002"
    await user.type(searchInput, "+9190000002");
    expect(screen.queryByText("Priya Sharma")).not.toBeInTheDocument();
    expect(screen.getByText("Meera Rao")).toBeInTheDocument();
    expect(screen.queryByText("Ananya Sen")).not.toBeInTheDocument();

    // 3. Search with no matches
    await user.clear(searchInput);
    await user.type(searchInput, "Nonexistent Victim");
    expect(screen.getByText("No matching alerts")).toBeInTheDocument();
    expect(screen.getByText('No alerts match "Nonexistent Victim".')).toBeInTheDocument();
    expect(screen.getByTestId("map")).toHaveAttribute("data-markers-count", "0");
  });

  it("handles inline Acknowledge button from queue card", async () => {
    const user = userEvent.setup();
    const inc = createIncidentItem("inc-1", "Priya Sharma", { status: "ACTIVE" });
    const { fetchSpy } = setupDashboardServer([inc]);
    renderDashboard();

    expect(await screen.findByText("Priya Sharma")).toBeInTheDocument();
    const ackButton = screen.getByRole("button", { name: "Acknowledge" });
    await user.click(ackButton);

    await waitFor(() => {
      const ackCall = fetchSpy.mock.calls.find(([u]) => String(u).includes("/inc-1/ack"));
      expect(ackCall).toBeDefined();
    });

    expect((await screen.findAllByText("Acknowledged")).length).toBeGreaterThan(0);
    expect(screen.getByText("Acknowledged by Asha Responder")).toBeInTheDocument();
  });

  it("displays incoming SOS banner on socket incident:new and allows dismissing it", async () => {
    const user = userEvent.setup();
    setupDashboardServer([]);
    renderDashboard();

    expect(await screen.findByText("No open alerts")).toBeInTheDocument();
    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = lastSocket();

    // Socket server emits incident:new
    socket.serverEmit("incident:new", {
      id: "inc-incoming",
      status: "ACTIVE",
      userName: "Ritu Verma",
      trigger: "BUTTON",
      triggeredAt: new Date().toISOString(),
      graceUntil: new Date().toISOString(),
      activatedAt: new Date().toISOString(),
      acknowledgedAt: null,
      resolvedAt: null,
      responderName: null,
      outcome: null,
      user: { id: "u-ritu", name: "Ritu Verma", phone: "+919800000000" },
      start: { lat: 12.97, lng: 77.59 },
    });

    // Alert banner is displayed
    expect(await screen.findByRole("alert")).toHaveTextContent("Ritu Verma sent an SOS");

    // Dismiss banner
    const dismissBtn = screen.getByRole("button", { name: "Dismiss" });
    await user.click(dismissBtn);

    await waitFor(() => {
      expect(screen.queryByText("Ritu Verma sent an SOS")).not.toBeInTheDocument();
    });
  });
});
