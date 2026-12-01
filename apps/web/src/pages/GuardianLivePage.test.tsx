// Audit 04 web #1: the guardian page's end states (410 body, 404, a live share:ended).
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch } from "../test/fetch";
import { lastSocket, socketIoMock, sockets } from "../test/fakeSocket";
import { App } from "../App";

vi.mock("socket.io-client", () => socketIoMock);
vi.mock("../components/LiveMap", () => ({ LiveMap: () => <div data-testid="map" /> }));

const TOKEN = "share-token-123";
const trackPath = `/api/public/track/${TOKEN}`;

const liveTrack = {
  user: { firstName: "Priya" },
  contact: { firstName: "Priya", phone: "+919800000000" },
  position: { lat: 12.97, lng: 77.59, accuracy: 10, battery: 80, recordedAt: new Date().toISOString() },
  trail: [{ lat: 12.97, lng: 77.59, recordedAt: new Date().toISOString() }],
  share: { expiresAt: new Date(Date.now() + 3_600_000).toISOString(), endedAt: null },
  incident: { id: "inc-1", status: "ACTIVE", triggeredAt: new Date().toISOString(), events: [] },
};

const gone = (reason: string, outcome: string | null = null) =>
  json(410, { error: { code: "SHARE_ENDED", message: "Gone", details: { ended: true, reason, outcome, endedAt: new Date().toISOString() } } });

function openGuardianPage() {
  window.history.pushState(null, "", `/t/${TOKEN}`);
  return render(<App />);
}

beforeEach(() => {
  sockets.length = 0;
});

describe("GuardianLivePage end states", () => {
  it("shows the resolved screen when a reloaded link answers 410 RESOLVED", async () => {
    mockFetch((url) => (url.pathname === trackPath ? gone("RESOLVED", "SAFE") : undefined));
    openGuardianPage();
    expect(await screen.findByRole("heading", { name: "She is safe" })).toBeInTheDocument();
    expect(screen.getByText(/A responder confirmed it/)).toBeInTheDocument();
    expect(sockets).toHaveLength(0); // no handshake for a dead link
  });

  it("never touches the responder session (no /auth/me), even on a browser that signed in before", async () => {
    localStorage.setItem("safetrack.session", "1");
    const fetchSpy = mockFetch((url) => (url.pathname === trackPath ? gone("EXPIRED") : undefined));
    openGuardianPage();
    await screen.findByRole("heading", { name: "Sharing has ended" });
    expect(fetchSpy.mock.calls.map(([u]) => String(u))).toEqual([trackPath]);
    localStorage.clear();
  });

  it("shows the ended screen when the link answers 410 EXPIRED", async () => {
    mockFetch((url) => (url.pathname === trackPath ? gone("EXPIRED") : undefined));
    openGuardianPage();
    expect(await screen.findByRole("heading", { name: "Sharing has ended" })).toBeInTheDocument();
  });

  it("shows the invalid-link screen for an unknown token (404)", async () => {
    mockFetch((url) => (url.pathname === trackPath ? json(404, { error: { code: "NOT_FOUND", message: "x" } }) : undefined));
    openGuardianPage();
    expect(await screen.findByRole("heading", { name: "Link not valid" })).toBeInTheDocument();
  });

  it("switches from live to 'Priya is safe' when share:ended arrives after RESOLVED", async () => {
    let ended = false;
    mockFetch((url) => (url.pathname === trackPath ? (ended ? gone("RESOLVED", "SAFE") : json(200, liveTrack)) : undefined));
    openGuardianPage();
    // The socket only connects once the link is known to be live.
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    expect(await screen.findByTestId("map")).toBeInTheDocument(); // mounts once the first location is in
    expect(lastSocket().opts.auth).toEqual({ shareToken: TOKEN });

    ended = true;
    lastSocket().serverEmit("share:ended", { reason: "RESOLVED" });
    expect(await screen.findByRole("heading", { name: "Priya is safe" })).toBeInTheDocument();
  });

  // Only a confirmed SAFE outcome may say "is safe".
  it.each([
    ["ASSISTED", "A responder reached her"],
    ["FALSE_ALARM", "Alert closed: accidental"],
    ["ESCALATED_112", "Handed to 112"],
    [null, "The alert is closed"],
  ])("titles the resolved screen by outcome (%s)", async (outcome, title) => {
    mockFetch((url) => (url.pathname === trackPath ? gone("RESOLVED", outcome) : undefined));
    openGuardianPage();
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.queryByText(/is safe/)).toBeNull();
  });

  it("uses her name on the end screen when the 410 body carries it", async () => {
    mockFetch((url) =>
      url.pathname === trackPath
        ? json(410, { ended: true, reason: "RESOLVED", outcome: "ASSISTED", firstName: "Priya", endedAt: new Date().toISOString() })
        : undefined,
    );
    openGuardianPage();
    expect(await screen.findByRole("heading", { name: "A responder reached Priya" })).toBeInTheDocument();
  });
});

describe("GuardianLivePage live updates", () => {
  // B1: a personal share now also receives incident:update after the grace window. An unknown incident id
  // (here: no incident at all yet) must refetch, so the guardian sees the SOS live.
  it("refetches the track when an incident:update arrives for an incident it doesn't know", async () => {
    const sharing = { ...liveTrack, incident: null };
    let sos = false;
    const fetchSpy = mockFetch((url) => (url.pathname === trackPath ? json(200, sos ? liveTrack : sharing) : undefined));
    openGuardianPage();
    expect(await screen.findByRole("heading", { name: "Priya is sharing her location" })).toBeInTheDocument();
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    const calls = fetchSpy.mock.calls.length;

    sos = true;
    lastSocket().serverEmit("incident:update", { id: "inc-1", status: "ACTIVE", lastEvent: null });
    expect(await screen.findByRole("heading", { name: "Priya needs help" })).toBeInTheDocument();
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(calls);
    expect(screen.getByRole("link", { name: /Call 112/ })).toBeInTheDocument();
  });

  it("accepts location events without a userId (share rooms)", async () => {
    mockFetch((url) => (url.pathname === trackPath ? json(200, liveTrack) : undefined));
    openGuardianPage();
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    lastSocket().serverEmit("location", { lat: 12.98, lng: 77.6, accuracy: 6, battery: 33, recordedAt: new Date().toISOString() });
    expect(await screen.findByText("33%")).toBeInTheDocument();
  });
});
