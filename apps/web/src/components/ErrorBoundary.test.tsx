// Audit 04 web #3: a map crash degrades to a message; any other render throw gets the screen fallback.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";
import { LiveMap } from "./LiveMap";

const mapState = vi.hoisted(() => ({ throwOnRender: true }));

// Make the map library itself blow up (bad coordinates, tile/library error).
vi.mock("maplibre-gl", () => {
  class MockMap {
    private _container: HTMLElement;
    constructor(options: any = {}) {
      if (mapState.throwOnRender) {
        throw new Error("Invalid LatLng object: (NaN, NaN)");
      }
      this._container = typeof options.container === "string"
        ? document.getElementById(options.container) || document.createElement("div")
        : options.container || document.createElement("div");
      if (this._container) {
        this._container.classList.add("maplibregl-map");
      }
    }
    on = vi.fn().mockReturnThis();
    off = vi.fn().mockReturnThis();
    panTo = vi.fn();
    flyTo = vi.fn();
    fitBounds = vi.fn();
    setCenter = vi.fn();
    setZoom = vi.fn();
    getZoom = vi.fn(() => 13);
    getContainer = vi.fn(() => this._container);
    getCanvas = vi.fn(() => document.createElement("canvas"));
    resize = vi.fn();
    remove = vi.fn(() => {
      if (this._container) this._container.classList.remove("maplibregl-map");
    });
    addControl = vi.fn();
    removeControl = vi.fn();
    getSource = vi.fn(() => null);
    addSource = vi.fn();
    removeSource = vi.fn();
    getLayer = vi.fn(() => null);
    addLayer = vi.fn();
    removeLayer = vi.fn();
    setStyle = vi.fn();
    isStyleLoaded = vi.fn(() => true);
    once = vi.fn((_e: string, h: Function) => {
      h();
      return this;
    });
  }

  class MockMarker {
    setLngLat = vi.fn().mockReturnThis();
    addTo = vi.fn().mockReturnThis();
    remove = vi.fn();
  }

  return {
    default: {
      Map: MockMap,
      Marker: MockMarker,
      NavigationControl: class {},
      ScaleControl: class {},
      AttributionControl: class {},
      LngLatBounds: class {
        extend = vi.fn().mockReturnThis();
      },
      setWorkerUrl: vi.fn(),
    },
    Map: MockMap,
    Marker: MockMarker,
    NavigationControl: class {},
    ScaleControl: class {},
    AttributionControl: class {},
    LngLatBounds: class {
      extend = vi.fn().mockReturnThis();
    },
    setWorkerUrl: vi.fn(),
  };
});

beforeEach(() => {
  mapState.throwOnRender = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("ErrorBoundary", () => {
  it("shows the map fallback when LiveMap throws, and Retry re-renders the map", async () => {
    render(
      <div>
        <h1>Incident</h1>
        <LiveMap />
      </div>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The map couldn't be displayed.");
    expect(screen.getByRole("heading", { name: "Incident" })).toBeInTheDocument(); // the page around it survives

    mapState.throwOnRender = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry map" }));
    expect(screen.getByTestId("maplibre-map")).toBeInTheDocument();
  });

  it("renders the screen fallback for any other render error and logs only the message", () => {
    function Boom(): never {
      throw new Error("bad payload");
    }
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on this screen.");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(console.error).toHaveBeenCalledWith("UI error:", "bad payload");
  });
});
