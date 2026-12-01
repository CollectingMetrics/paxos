// LiveMap: (marker positioning) (style swaps keep app layers) (one HUD) (context
// loss) /18 (sensible fits, z17 cap) (missing sprites, recoloured basemap), Beacon markers.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { StyleSpecification } from "maplibre-gl";
import { LiveMap } from "./LiveMap";
import mapCss from "./map.css?raw";
import { clampZoom, sensibleCluster } from "./map/camera";
import { BEACON_FALLBACK, beaconBasemap, readMapPalette } from "./map/mapStyle";

const reg = vi.hoisted(() => ({ maps: [] as any[] }));

vi.mock("maplibre-gl", () => {
  class MockMap {
    handlers: Record<string, Function[]> = {};
    sources = new Map<string, any>();
    layers: string[] = [];
    container: HTMLElement;
    constructor(options: any) {
      this.container = options.container;
      this.container.classList.add("maplibregl-map");
      reg.maps.push(this);
    }
    on(e: string, h: Function) {
      (this.handlers[e] ||= []).push(h);
      return this;
    }
    off() {
      return this;
    }
    once(e: string, h: Function) {
      return this.on(e, h);
    }
    emit(e: string, data: any = {}) {
      (this.handlers[e] || []).forEach((h) => h(data));
    }
    /** Simulates a (re)loaded style: the remote style knows nothing about the app's layers. */
    wipeStyle() {
      this.sources.clear();
      this.layers = [];
    }
    setStyle = vi.fn();
    setMissingStyleImageResolver = vi.fn();
    addControl = vi.fn();
    getSource = vi.fn((id: string) => this.sources.get(id) ?? undefined);
    addSource = vi.fn((id: string, spec: any) => this.sources.set(id, { spec, setData: vi.fn() }));
    getLayer = vi.fn((id: string) => (this.layers.includes(id) ? { id } : undefined));
    addLayer = vi.fn((l: any) => this.layers.push(l.id));
    getStyle = vi.fn(() => ({ layers: [{ id: "label", type: "symbol" }] }));
    hasImage = vi.fn(() => false);
    addImage = vi.fn();
    easeTo = vi.fn();
    jumpTo = vi.fn();
    fitBounds = vi.fn();
    zoomIn = vi.fn();
    zoomOut = vi.fn();
    getZoom = vi.fn(() => 13);
    getBearing = vi.fn(() => 0);
    getPitch = vi.fn(() => 0);
    triggerRepaint = vi.fn();
    resize = vi.fn();
    remove = vi.fn(() => this.container.classList.remove("maplibregl-map"));
  }
  class MockMarker {
    el: HTMLElement;
    lngLat: [number, number] = [0, 0];
    constructor(o: any) {
      this.el = o.element;
      this.el.classList.add("maplibregl-marker");
    }
    setLngLat(c: [number, number]) {
      this.lngLat = c;
      return this;
    }
    addTo(map: any) {
      map.container.appendChild(this.el);
      return this;
    }
    remove() {
      this.el.remove();
      return this;
    }
    getElement() {
      return this.el;
    }
  }
  class LngLatBounds {
    pts: [number, number][] = [];
    extend(p: [number, number]) {
      this.pts.push(p);
      return this;
    }
  }
  class Ctl {}
  const mod = { Map: MockMap, Marker: MockMarker, LngLatBounds, ScaleControl: Ctl, AttributionControl: Ctl, setWorkerUrl: vi.fn() };
  return { ...mod, default: mod };
});

const last = () => reg.maps[reg.maps.length - 1];
async function loaded() {
  const map = last();
  await act(async () => {
    map.emit("style.load");
    map.emit("load");
  });
  return map;
}

describe("marker positioning", () => {
  it("never sets `position` on the marker root (MapLibre owns it)", () => {
    const css = mapCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const offending = rules.filter(([, sel, body]) =>
      sel!.split(",").some((s: string) => /^\s*\.(st-marker|maplibregl-marker)(\[[^\]]*\])?\s*$/.test(s)) && /(^|;|\s)position\s*:/.test(body!),
    );
    expect(offending).toEqual([]);
  });

  it("renders every marker as a direct marker root with no inline position", () => {
    render(
      <LiveMap
        markers={[
          { id: "a", lat: 12.97, lng: 77.59, tone: "sos" },
          { id: "b", lat: 12.98, lng: 77.6, tone: "warning" },
          { id: "c", lat: 12.99, lng: 77.61, tone: "success" },
        ]}
      />,
    );
    const roots = document.querySelectorAll(".maplibregl-marker.st-marker");
    expect(roots).toHaveLength(3);
    roots.forEach((r) => expect((r as HTMLElement).style.position).toBe(""));
  });
});

describe("style lifecycle", () => {
  it("loads the style once, swaps only on a real theme change, and re-adds app layers after every style.load", async () => {
    const trail = [
      { lat: 12.97, lng: 77.59 },
      { lat: 12.971, lng: 77.591 },
    ];
    const { rerender } = render(<LiveMap theme="dark" trail={trail} />);
    const map = await loaded();
    expect(map.setStyle).toHaveBeenCalledTimes(1);
    expect(map.setStyle.mock.calls[0][0]).toMatch(/styles\/dark$/);
    expect(typeof map.setStyle.mock.calls[0][1].transformStyle).toBe("function");
    expect(map.layers).toEqual(["st-accuracy-fill", "st-accuracy-line", "st-trail-casing", "st-trail"]);
    // Trail source carries line metrics (fading trail) and sits under the first label layer.
    expect(map.sources.get("st-trail-source").spec.lineMetrics).toBe(true);
    expect(map.addLayer.mock.calls.at(-1)[1]).toBe("label");

    rerender(<LiveMap theme="dark" trail={[...trail]} />);
    expect(map.setStyle).toHaveBeenCalledTimes(1);

    rerender(<LiveMap theme="light" trail={trail} />);
    expect(map.setStyle).toHaveBeenCalledTimes(2);
    expect(map.setStyle.mock.calls[1][0]).toMatch(/styles\/positron$/);

    map.wipeStyle();
    await act(async () => map.emit("style.load"));
    expect(map.layers).toContain("st-trail");
    expect(map.sources.get("st-trail-source")).toBeDefined();
  });

  it("keeps a closed incident's trail (no data tick needed after load)", async () => {
    render(
      <LiveMap
        trail={[
          { lat: 12.97, lng: 77.59 },
          { lat: 12.972, lng: 77.592 },
        ]}
      />,
    );
    const map = await loaded();
    const data = map.sources.get("st-trail-source").spec.data;
    expect(data.features[0].geometry.coordinates).toHaveLength(2);
  });

  it("answers missing sprite images with a transparent pixel", async () => {
    render(<LiveMap />);
    const map = await loaded();
    map.emit("styleimagemissing", { id: "wood-pattern" });
    expect(map.addImage).toHaveBeenCalledWith("wood-pattern", expect.objectContaining({ width: 1, height: 1 }));
    expect(map.setMissingStyleImageResolver).toHaveBeenCalled();
  });
});

describe("Beacon markers", () => {
  it("are focusable buttons with labels, pulse only when asked, and activate on Enter", async () => {
    const onClick = vi.fn();
    render(
      <LiveMap
        markers={[
          { id: "sos", lat: 12.97, lng: 77.59, tone: "sos", halo: true, label: "Priya · Active", onClick },
          { id: "ack", lat: 12.98, lng: 77.6, tone: "warning", label: "Meera · Acknowledged" },
        ]}
      />,
    );
    const sos = screen.getByRole("button", { name: "Priya · Active" });
    expect(sos).toHaveAttribute("tabindex", "0");
    expect(sos.querySelector(".st-mk--pulse")).not.toBeNull();
    expect(sos.querySelectorAll(".st-mk__ring")).toHaveLength(3);
    const ack = screen.getByRole("img", { name: "Meera · Acknowledged" });
    expect(ack.querySelector(".st-mk--pulse")).toBeNull();
    expect(ack.querySelector(".st-mk--warning")).not.toBeNull();

    sos.focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("moves a marker without rebuilding its DOM (pulse doesn't restart on every GPS tick)", () => {
    const { rerender } = render(<LiveMap markers={[{ id: "m", lat: 12.97, lng: 77.59, tone: "sos", halo: true }]} />);
    const core = document.querySelector(".st-mk__core");
    rerender(<LiveMap markers={[{ id: "m", lat: 12.975, lng: 77.595, tone: "sos", halo: true }]} />);
    expect(document.querySelector(".st-mk__core")).toBe(core);
  });

  it("highlights and flies to the selected marker", async () => {
    const markers = [
      { id: "a", lat: 12.97, lng: 77.59 },
      { id: "b", lat: 12.99, lng: 77.62 },
    ];
    const { rerender } = render(<LiveMap markers={markers} />);
    const map = await loaded();
    rerender(<LiveMap markers={markers} selectedId="b" />);
    expect(document.querySelector(".st-mk--selected")).not.toBeNull();
    expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ center: [77.62, 12.99] }));
  });
});

describe("HUD (one group, reserved corners)", () => {
  it("puts zoom, compass and the follow chip in one HUD column", async () => {
    const user = userEvent.setup();
    const p = { lat: 12.9716, lng: 77.5946 };
    render(<LiveMap center={p} follow={p} markers={[{ id: "m", ...p, label: "Live location" }]} />);
    const map = await loaded();
    const hud = screen.getByTestId("map-hud");
    const follow = screen.getByRole("button", { name: /Following/ });
    expect(hud).toContainElement(follow);
    expect(hud).toContainElement(screen.getByRole("button", { name: "Zoom in" }));
    expect(hud).toContainElement(screen.getByRole("button", { name: "Reset map to north" }));
    expect(follow).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(map.zoomIn).toHaveBeenCalled();

    act(() => map.emit("dragstart"));
    expect(screen.getByRole("button", { name: /Re-centre/ })).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: /Re-centre/ }));
    expect(screen.getByRole("button", { name: /Following/ })).toBeInTheDocument();
  });

  it("offers Fit alerts in the HUD only after the user moves the map", async () => {
    render(<LiveMap fitTo={[{ lat: 12.97, lng: 77.59 }]} fitKey="a" />);
    const map = await loaded();
    expect(screen.queryByRole("button", { name: /Fit alerts/ })).toBeNull();
    act(() => map.emit("movestart", { originalEvent: new Event("wheel") }));
    expect(screen.getByTestId("map-hud")).toContainElement(screen.getByRole("button", { name: /Fit alerts/ }));
  });

  it("sets the wrapper colour-scheme to the map theme (light guardian controls stay readable)", () => {
    render(<LiveMap theme="light" />);
    expect(screen.getByTestId("maplibre-map").parentElement).toHaveAttribute("data-map-theme", "light");
    expect(screen.getByTestId("maplibre-map").parentElement!.style.colorScheme).toBe("light");
  });
});

describe("Camera", () => {
  it("fits open incidents on load instantly, capped at z17", async () => {
    render(
      <LiveMap
        fitTo={[
          { lat: 12.97, lng: 77.59 },
          { lat: 12.99, lng: 77.62 },
        ]}
        fitKey="a,b"
      />,
    );
    const map = await loaded();
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    expect(map.fitBounds.mock.calls[0][1]).toMatchObject({ maxZoom: 17, duration: 0 });
  });

  it("ignores far-away outliers instead of zooming out to the world (Closed tab)", () => {
    const blr = [
      { lat: 12.97, lng: 77.59 },
      { lat: 12.99, lng: 77.62 },
      { lat: 13.02, lng: 77.55 },
    ];
    const far = [
      { lat: 51.5, lng: -0.12 },
      { lat: 40.7, lng: -74 },
    ];
    expect(sensibleCluster([far[0]!, ...blr, far[1]!])).toEqual(blr);
    expect(sensibleCluster(blr)).toEqual(blr);
  });

  it("clamps single-point zoom to 15..17", () => {
    expect(clampZoom(3)).toBe(15);
    expect(clampZoom(19)).toBe(17);
    expect(clampZoom(16)).toBe(16);
  });
});

describe("WebGL context loss", () => {
  it("rebuilds on a fresh canvas once, then shows the recovery overlay; Reload map re-creates the map", async () => {
    render(<LiveMap />);
    const first = await loaded();
    const before = reg.maps.length;
    act(() => first.emit("webglcontextlost"));
    await waitFor(() => expect(reg.maps.length).toBe(before + 1)); // automatic rebuild
    expect(first.remove).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();

    const second = await loaded();
    act(() => second.emit("webglcontextlost")); // again within 30 s: no loop, ask the user
    expect(screen.getByRole("alert")).toHaveTextContent("The map stopped drawing.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Reload map" }));
    await waitFor(() => expect(reg.maps.length).toBe(before + 2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rebuilds the map cleanly when the context comes back", async () => {
    render(<LiveMap />);
    const map = await loaded();
    const before = reg.maps.length;
    act(() => map.emit("webglcontextrestored"));
    await waitFor(() => expect(reg.maps.length).toBe(before + 1));
    expect(map.remove).toHaveBeenCalled();
  });
});

describe("Beacon basemap", () => {
  const style = {
    version: 8,
    sources: {},
    layers: [
      { id: "background", type: "background", paint: { "background-color": "rgb(12,12,12)" } },
      { id: "water", type: "fill", source: "x", paint: { "fill-color": "rgb(27,27,29)" } },
      { id: "landcover_wood", type: "fill", source: "x", paint: { "fill-pattern": "wood-pattern" } },
      { id: "aeroway-area", type: "fill", source: "x", paint: { "fill-color": "#000" } },
      { id: "highway_minor", type: "line", source: "x", paint: { "line-color": "#181818" } },
      { id: "highway_major_inner", type: "line", source: "x", paint: { "line-color": "#111" } },
      {
        id: "place_city",
        type: "symbol",
        source: "x",
        layout: { "icon-image": ["step", ["zoom"], "circle-11", 9, ""], "text-field": "{name}" },
        paint: { "text-color": "#666" },
      },
    ],
  } as unknown as StyleSpecification;

  it("recolours the dark style to Night neutrals and drops missing sprite references", () => {
    const p = BEACON_FALLBACK.dark;
    const out = beaconBasemap(style, "dark", p);
    const byId = Object.fromEntries(out.layers.map((l: any) => [l.id, l]));
    expect(byId.background.paint["background-color"]).toBe("#121A26");
    expect(byId.water.paint["fill-color"]).toBe("#0E1520");
    expect(byId.landcover_wood.paint["fill-pattern"]).toBeUndefined();
    expect(byId["aeroway-area"].paint["fill-color"]).toBe("#18212F"); // no black slabs
    expect(byId.highway_minor.paint["line-color"]).toBe("#18212F");
    expect(byId.highway_major_inner.paint["line-color"]).toBe("#2B3747");
    expect(byId.place_city.layout["icon-image"]).toBeUndefined();
    expect(byId.place_city.paint["text-color"]).toBe(p.fgMuted);
  });

  it("falls back to Beacon values when the CSS tokens can't be read", () => {
    expect(readMapPalette("light")).toEqual(BEACON_FALLBACK.light);
  });

  it("handles empty markers and trail arrays on mount and unmount", () => {
    const { unmount } = render(<LiveMap markers={[]} trail={[]} theme="dark" />);
    expect(document.querySelector(".maplibregl-map")).toBeInTheDocument();
    unmount();
    expect(document.querySelector(".maplibregl-map")).not.toBeInTheDocument();
  });
});
