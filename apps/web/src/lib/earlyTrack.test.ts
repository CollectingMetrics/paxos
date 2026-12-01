import { afterEach, describe, expect, it, vi } from "vitest";
import { startEarlyTrack, takeEarlyTrack } from "./earlyTrack";

afterEach(() => vi.unstubAllGlobals());

describe("early guardian request", () => {
  it("starts the track request for /t/:token links and hands it out once", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    startEarlyTrack("/t/abc%20def");
    expect(fetch).toHaveBeenCalledWith("/api/public/track/abc%20def", expect.anything());
    expect(takeEarlyTrack("other")).toBeNull();
    await expect(takeEarlyTrack("abc def")).resolves.toEqual({ ok: 1 });
    expect(takeEarlyTrack("abc def")).toBeNull();
  });

  it("does nothing on other pages or malformed links", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    startEarlyTrack("/dashboard");
    startEarlyTrack("/t/%E0%A4%A");
    expect(fetch).not.toHaveBeenCalled();
  });
});
