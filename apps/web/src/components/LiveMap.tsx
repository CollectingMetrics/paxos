import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./map.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorBoundary } from "./ErrorBoundary";
import { Button } from "./ui/Button";
import type { Tone } from "./ui/StatusLabel";
import { beaconHtml } from "./map/beacon";
import { clampZoom, FIT_MAX_ZOOM, fitPadding, sensibleCluster } from "./map/camera";
import { MapHud, type HudChip } from "./map/MapHud";
import { beaconBasemap, readMapPalette, STYLE_URL, type MapScheme } from "./map/mapStyle";
import { syncOverlays, type OverlayData } from "./map/overlays";

if (typeof (maplibregl as { setWorkerUrl?: (u: string) => void }).setWorkerUrl === "function") {
  (maplibregl as { setWorkerUrl?: (u: string) => void }).setWorkerUrl?.(workerUrl);
}

type MapLibreMap = maplibregl.Map;
type MapLibreMarker = maplibregl.Marker;

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface Marker extends MapPoint {
  id: string;
  /** Status tone from the shared STATUS map (StatusLabel.tsx). */
  tone?: Tone;
  /** Beacon pulse. Only for an ACTIVE, unacknowledged incident (static under reduced motion). */
  halo?: boolean;
  /** "start" = hollow origin ring; "live" (default) = Beacon. */
  kind?: "live" | "start";
  /** Last fix is old: the core goes hollow and the glow goes out. */
  stale?: boolean;
  /** GPS accuracy in metres, drawn as a soft circle instead of a number. */
  accuracy?: number | null;
  /** Accessible name + hover/focus tooltip ("Priya · Active 2:13"). */
  label?: string;
  onClick?: () => void;
}

export type AttributionPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "topleft"
  | "topright"
  | "bottomleft"
  | "bottomright";

interface Props {
  center?: MapPoint;
  zoom?: number;
  markers?: Marker[];
  trail?: MapPoint[];
  /** Point to follow. Shows the Following / Re-centre chip; dragging the map pauses following. */
  follow?: MapPoint | null;
  /** Fit these points whenever `fitKey` changes (e.g. the set of open incidents). Max zoom 17. */
  fitTo?: MapPoint[];
  fitKey?: string;
  /** Highlight this marker and fly to it when it changes (e.g. the selected / hovered queue row). */
  selectedId?: string | null;
  className?: string;
  /** Basemap: Beacon Night (OpenFreeMap dark, recoloured) or Beacon Day (Positron, recoloured). */
  theme?: MapScheme;
  /** Default top-left (with the scale); the bottom edge is left to page overlays. */
  attributionPosition?: AttributionPosition;
}

const BENGALURU: MapPoint = { lat: 12.9716, lng: 77.5946 };
const ok = (p: MapPoint | null | undefined): p is MapPoint => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const MOTION_MS = 600;

function normalizeAttribution(pos?: AttributionPosition): "top-left" | "top-right" | "bottom-left" | "bottom-right" {
  if (pos === "topleft") return "top-left";
  if (pos === "topright") return "top-right";
  if (pos === "bottomleft") return "bottom-left";
  if (pos === "bottomright") return "bottom-right";
  return pos || "top-left";
}

const TRANSPARENT_PIXEL = { width: 1, height: 1, data: new Uint8Array(4) };

function LiveMapInner({
  center = BENGALURU,
  zoom = 13,
  markers = [],
  trail = [],
  follow,
  fitTo,
  fitKey,
  selectedId,
  className,
  theme = "dark",
  attributionPosition,
  onReload,
  onContextLost,
}: Props & { onReload: () => void; onContextLost: () => boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  // NB: a Map of id → marker; the audit probe (scratchpad/a2/audit.mjs) reads it through the fiber.
  const activeMarkersRef = useRef<Map<string, MapLibreMarker>>(new Map());
  const markerSigRef = useRef<Map<string, string>>(new Map());
  const markersClickRef = useRef<Record<string, (() => void) | undefined>>({});
  const appliedThemeRef = useRef<MapScheme>(theme);
  const styleReadyRef = useRef(false);
  const overlayRef = useRef<OverlayData>({ trail: [], accuracy: null });
  const [following, setFollowing] = useState(true);
  const [userPanned, setUserPanned] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [view, setView] = useState({ bearing: 0, pitch: 0 });
  const [initError, setInitError] = useState<Error | null>(null);

  if (initError) throw initError;

  const canFollow = follow !== undefined;
  const positions = useMemo<[number, number][]>(() => trail.filter(ok).map((p) => [p.lng, p.lat]), [trail]);
  const safeMarkers = useMemo(() => markers.filter(ok), [markers]);

  useEffect(() => {
    const next: Record<string, (() => void) | undefined> = {};
    safeMarkers.forEach((m) => (next[m.id] = m.onClick));
    markersClickRef.current = next;
  }, [safeMarkers]);

  /** Push trail + accuracy into the style (only once the style is in place; style.load re-runs it). */
  const pushOverlays = useCallback(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    try {
      syncOverlays(map, readMapPalette(appliedThemeRef.current), overlayRef.current);
    } catch {
      /* style swapped mid-call; the next style.load re-adds everything */
    }
  }, []);

  /** Load the remote style recoloured to Beacon. Custom layers return on the following `style.load`. */
  const applyStyle = useCallback((map: MapLibreMap, scheme: MapScheme) => {
    appliedThemeRef.current = scheme;
    styleReadyRef.current = false;
    map.setStyle(STYLE_URL[scheme], {
      diff: false,
      transformStyle: (_prev, next) => beaconBasemap(next, scheme, readMapPalette(scheme)),
    });
  }, []);

  // 1. Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    try {
      const initialCenter: [number, number] = ok(center) ? [center.lng, center.lat] : [BENGALURU.lng, BENGALURU.lat];
      const map = new maplibregl.Map({
        container: containerRef.current,
        center: initialCenter,
        zoom,
        maxPitch: 60,
        attributionControl: false,
      });
      mapRef.current = map;

      // reserved corners: scale (and attribution by default) top-left, HUD top-right, bottom = page.
      map.addControl(new maplibregl.ScaleControl({ maxWidth: 96, unit: "metric" }), "top-left");
      map.addControl(new maplibregl.AttributionControl({ compact: true }), normalizeAttribution(attributionPosition));
      // MapLibre opens compact attribution on first render; on phone-width maps keep it collapsed to its (i) toggle
      // so it doesn't sit across the map. The full credit stays one tap away.
      const host = containerRef.current;
      if (host.clientWidth < 640) {
        map.once("load", () => host.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
      }

      // Anything the sprite lacks becomes a transparent pixel, before MapLibre warns about it.
      const addBlank = (id: string) => {
        try {
          if (!map.hasImage(id)) map.addImage(id, TRANSPARENT_PIXEL);
        } catch {
          /* style mid-swap */
        }
      };
      map.setMissingStyleImageResolver?.(addBlank);
      map.on("styleimagemissing", (e: { id: string }) => addBlank(e.id));

      const pause = () => {
        setFollowing(false);
        setUserPanned(true);
      };
      map.on("dragstart", pause);
      map.on("movestart", (e: { originalEvent?: unknown }) => {
        if (e?.originalEvent) pause();
      });
      map.on("rotate", () => setView((v) => ({ ...v, bearing: map.getBearing?.() ?? 0 })));
      map.on("pitch", () => setView((v) => ({ ...v, pitch: map.getPitch?.() ?? 0 })));

      const onStyleReady = () => {
        styleReadyRef.current = true;
        pushOverlays();
      };
      map.on("style.load", onStyleReady);
      map.on("load", () => {
        onStyleReady();
        setMapLoaded(true);
      });

      // A lost GPU context leaves a blank canvas and MapLibre keeps rendering into it (Chrome logs
      // "reading 'vertexBuffer'" every frame). Rebuild on a fresh canvas right away; if that already
      // happened recently, stop and show the overlay with a manual Reload instead (no rebuild loops).
      map.on("webglcontextlost", () => {
        if (onContextLost()) return;
        setContextLost(true);
        // Stop the dead render loop now; Reload map mounts a fresh one.
        setTimeout(() => {
          try {
            map.remove();
          } catch {
            /* already gone */
          }
        }, 0);
      });
      map.on("webglcontextrestored", () => onReload());

      applyStyle(map, theme);

      const resizeObserver = new ResizeObserver(() => {
        try {
          map.resize();
        } catch {
          /* map may be tearing down */
        }
      });
      resizeObserver.observe(containerRef.current);

      const markersMap = activeMarkersRef.current;
      const sigs = markerSigRef.current;
      return () => {
        resizeObserver.disconnect();
        markersMap.forEach((m) => m.remove());
        markersMap.clear();
        sigs.clear();
        try {
          map.remove();
        } catch {
          /* already removed after a context loss */
        }
        mapRef.current = null;
        styleReadyRef.current = false;
        setMapLoaded(false);
      };
    } catch (err) {
      setInitError(err instanceof Error ? err : new Error(String(err)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. swap the style only on a real theme change (never on first load).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || appliedThemeRef.current === theme) return;
    applyStyle(map, theme);
  }, [theme, applyStyle]);

  // 3. A centre that arrives after mount (data loaded later) is applied once, without animation.
  const hasInitializedCenter = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !ok(center) || hasInitializedCenter.current) return;
    hasInitializedCenter.current = true;
    map.jumpTo?.({ center: [center.lng, center.lat], zoom });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center?.lat, center?.lng, zoom, mapLoaded]);

  // 4. Trail + accuracy data → refs → style (re-added on every style.load).
  useEffect(() => {
    const primary = safeMarkers.find((m) => m.kind !== "start" && m.accuracy && m.accuracy > 0 && m.accuracy < 2000);
    overlayRef.current = {
      trail: positions,
      accuracy: primary ? { lng: primary.lng, lat: primary.lat, metres: primary.accuracy! } : null,
    };
    pushOverlays();
  }, [positions, safeMarkers, pushOverlays]);

  // 5. Beacon markers. DOM is rewritten only when a marker's look changes (keeps the pulse smooth).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const ids = new Set(safeMarkers.map((m) => m.id));
    activeMarkersRef.current.forEach((inst, id) => {
      if (!ids.has(id)) {
        inst.remove();
        activeMarkersRef.current.delete(id);
        markerSigRef.current.delete(id);
      }
    });

    safeMarkers.forEach((m) => {
      const selected = selectedId != null && m.id === selectedId;
      const html = beaconHtml({
        tone: m.tone,
        pulse: m.halo,
        kind: m.kind,
        stale: m.stale,
        selected,
        label: m.label,
      });
      let inst = activeMarkersRef.current.get(m.id);
      if (!inst) {
        const el = document.createElement("div");
        el.className = "st-marker";
        let startX = 0;
        let startY = 0;
        let dragDist = 0;
        el.addEventListener("pointerdown", (e) => {
          dragDist = 0;
          startX = e.clientX;
          startY = e.clientY;
        });
        el.addEventListener("pointermove", (e) => {
          dragDist = Math.hypot(e.clientX - startX, e.clientY - startY);
        });
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          if (dragDist > 6) return;
          markersClickRef.current[m.id]?.();
        });
        el.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            markersClickRef.current[m.id]?.();
          }
        });
        inst = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([m.lng, m.lat]).addTo(map);
        activeMarkersRef.current.set(m.id, inst);
      } else {
        inst.setLngLat([m.lng, m.lat]);
      }

      const el = inst.getElement();
      el.setAttribute("role", m.onClick ? "button" : "img");
      if (m.onClick) el.setAttribute("tabindex", "0");
      else el.removeAttribute("tabindex");
      if (m.label) el.setAttribute("aria-label", m.label);
      else el.removeAttribute("aria-label");
      el.dataset.tone = m.tone ?? "neutral";
      // Selected and SOS markers draw above the rest (z-index only; never `position`, see).
      el.style.zIndex = selected ? "3" : m.halo ? "2" : m.kind === "start" ? "0" : "1";
      if (markerSigRef.current.get(m.id) !== html) {
        el.innerHTML = html;
        markerSigRef.current.set(m.id, html);
      }
    });
  }, [safeMarkers, selectedId]);

  // 6. Follow mode: keep the followed point centred (first time without animation).
  const hasFollowed = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !following || !ok(follow)) return;
    const c: [number, number] = [follow.lng, follow.lat];
    if (!hasFollowed.current) {
      hasFollowed.current = true;
      map.jumpTo?.({ center: c });
    } else map.easeTo({ center: c, duration: MOTION_MS });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follow?.lat, follow?.lng, following, mapLoaded]);

  // 7. Fit: the sensible cluster of `fitTo`, capped at z17. The first fit is instant.
  const fit = useCallback((points: MapPoint[] | undefined, animate: boolean) => {
    const map = mapRef.current;
    if (!map || !points) return false;
    const pts = sensibleCluster(points.filter(ok));
    if (pts.length === 0) return false;
    const duration = animate ? MOTION_MS : 0;
    if (pts.length === 1) {
      map.easeTo({ center: [pts[0]!.lng, pts[0]!.lat], zoom: clampZoom(map.getZoom()), duration });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      pts.forEach((p) => bounds.extend([p.lng, p.lat]));
      map.fitBounds(bounds, { padding: fitPadding(containerRef.current), maxZoom: FIT_MAX_ZOOM, duration });
    }
    return true;
  }, []);

  const lastFitKeyRef = useRef<string | undefined>(undefined);
  const hasFitted = useRef(false);
  useEffect(() => {
    if (!mapLoaded || !fitTo || fitKey === undefined || lastFitKeyRef.current === fitKey) return;
    lastFitKeyRef.current = fitKey;
    if (fit(fitTo, hasFitted.current)) hasFitted.current = true;
  }, [fitKey, mapLoaded, fitTo, fit]);

  // 8. Selecting a marker flies to it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || selectedId == null) return;
    const m = safeMarkers.find((x) => x.id === selectedId);
    if (!m) return;
    map.easeTo({ center: [m.lng, m.lat], zoom: clampZoom(map.getZoom()), duration: MOTION_MS });
    // Only when the selection changes, not on every location tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, mapLoaded]);

  const recentre = useCallback(() => {
    setFollowing(true);
    setUserPanned(false);
    if (ok(follow) && mapRef.current) mapRef.current.easeTo({ center: [follow.lng, follow.lat], duration: MOTION_MS });
  }, [follow]);

  const refitAll = useCallback(() => {
    setUserPanned(false);
    fit(fitTo, true);
  }, [fit, fitTo]);

  let chip: HudChip = null;
  if (canFollow && ok(follow)) chip = { kind: "follow", following, onClick: recentre };
  else if (!canFollow && fitTo && fitTo.length > 0 && userPanned) chip = { kind: "fit", onClick: refitAll };

  return (
    <div
      className={`st-map st-map--${theme} ${className ?? "h-full w-full"}`}
      style={{ colorScheme: theme }}
      data-map-theme={theme}
    >
      <div ref={containerRef} data-testid="maplibre-map" className="st-map__canvas" />

      <MapHud
        bearing={view.bearing}
        pitch={view.pitch}
        onZoomIn={() => mapRef.current?.zoomIn?.({ duration: 200 })}
        onZoomOut={() => mapRef.current?.zoomOut?.({ duration: 200 })}
        onResetNorth={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 300 })}
        chip={chip}
      />

      {contextLost && (
        <div role="alert" className="st-map__lost">
          <p className="st-map__lost-title">The map stopped drawing.</p>
          <p className="st-map__lost-body">Your graphics driver reset it. Alerts and actions still work.</p>
          <Button variant="outline" size="sm" onClick={onReload}>
            Reload map
          </Button>
        </div>
      )}
    </div>
  );
}

export const LiveMap = memo(function LiveMap(props: Props) {
  const [retryKey, setRetryKey] = useState(0);
  const reload = useCallback(() => setRetryKey((k) => k + 1), []);
  const lastAutoRebuild = useRef(0);
  /** One automatic rebuild per 30 s; returns false when the caller should show the overlay instead. */
  const autoRebuild = useCallback(() => {
    const now = Date.now();
    if (now - lastAutoRebuild.current < 30_000) return false;
    lastAutoRebuild.current = now;
    setTimeout(() => setRetryKey((k) => k + 1), 0);
    return true;
  }, []);

  return (
    <ErrorBoundary
      resetKey={retryKey}
      fallback={(reset) => (
        <div
          role="alert"
          className={`${props.className ?? "h-full w-full"} flex flex-col items-center justify-center gap-3 bg-surface text-subhead text-fg-muted`}
        >
          <span>The map couldn't be displayed.</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              reload();
              reset();
            }}
          >
            Retry map
          </Button>
        </div>
      )}
    >
      <LiveMapInner key={retryKey} {...props} onReload={reload} onContextLost={autoRebuild} />
    </ErrorBoundary>
  );
});
