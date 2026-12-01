import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

// jsdom gaps used by the pages (theme follows prefers-color-scheme; maps observe their size).
if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })),
  });
}
if (!("ResizeObserver" in window)) {
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof HTMLDialogElement !== "undefined") {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
}

if (!window.URL.createObjectURL) {
  window.URL.createObjectURL = vi.fn(() => "blob:mock");
}
if (!window.URL.revokeObjectURL) {
  window.URL.revokeObjectURL = vi.fn();
}

// MapLibre GL mock for jsdom test suite
vi.mock("maplibre-gl", () => {
  class MockMap {
    private _handlers: Record<string, Function[]> = {};
    private _container: HTMLElement;
    constructor(options: any = {}) {
      this._container = typeof options.container === "string"
        ? document.getElementById(options.container) || document.createElement("div")
        : options.container || document.createElement("div");
      if (this._container) {
        this._container.classList.add("maplibregl-map");
      }
      setTimeout(() => {
        this._emit("load");
      }, 0);
    }
    on(event: string, handler: Function) {
      this._handlers[event] = this._handlers[event] || [];
      this._handlers[event].push(handler);
      return this;
    }
    off(event: string, handler: Function) {
      if (this._handlers[event]) {
        this._handlers[event] = this._handlers[event].filter((h) => h !== handler);
      }
      return this;
    }
    _emit(event: string, data?: any) {
      (this._handlers[event] || []).forEach((h) => h(data));
    }
    panTo = vi.fn();
    flyTo = vi.fn();
    easeTo = vi.fn();
    fitBounds = vi.fn();
    setCenter = vi.fn();
    setZoom = vi.fn();
    getZoom = vi.fn(() => 13);
    getCenter = vi.fn(() => ({ lat: 12.9716, lng: 77.5946 }));
    getContainer = vi.fn(() => this._container);
    getCanvas = vi.fn(() => document.createElement("canvas"));
    resize = vi.fn();
    remove = vi.fn(() => {
      if (this._container) {
        this._container.classList.remove("maplibregl-map");
      }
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
    stop = vi.fn();
    hasImage = vi.fn(() => false);
    addImage = vi.fn();
    isStyleLoaded = vi.fn(() => true);
    once = vi.fn((event: string, handler: Function) => {
      handler();
      return this;
    });
  }

  class MockMarker {
    private _element: HTMLElement;
    private _lngLat: [number, number] = [0, 0];
    constructor(options?: any) {
      this._element = options?.element || document.createElement("div");
      this._element.classList.add("maplibregl-marker");
    }
    setLngLat(coords: [number, number]) {
      this._lngLat = coords;
      return this;
    }
    getLngLat() {
      return { lng: this._lngLat[0], lat: this._lngLat[1] };
    }
    addTo(map: any) {
      const container = map.getContainer?.() || document.body;
      if (container) container.appendChild(this._element);
      return this;
    }
    remove() {
      if (this._element.parentNode) {
        this._element.parentNode.removeChild(this._element);
      }
      return this;
    }
    getElement() {
      return this._element;
    }
  }

  class MockNavigationControl {}
  class MockScaleControl {}
  class MockAttributionControl {}
  class MockLngLatBounds {
    extend = vi.fn().mockReturnThis();
    getNorthEast = vi.fn();
    getSouthWest = vi.fn();
  }

  return {
    default: {
      Map: MockMap,
      Marker: MockMarker,
      NavigationControl: MockNavigationControl,
      ScaleControl: MockScaleControl,
      AttributionControl: MockAttributionControl,
      LngLatBounds: MockLngLatBounds,
      supported: vi.fn(() => true),
      setWorkerUrl: vi.fn(),
    },
    Map: MockMap,
    Marker: MockMarker,
    NavigationControl: MockNavigationControl,
    ScaleControl: MockScaleControl,
    AttributionControl: MockAttributionControl,
    LngLatBounds: MockLngLatBounds,
    supported: vi.fn(() => true),
    setWorkerUrl: vi.fn(),
  };
});

