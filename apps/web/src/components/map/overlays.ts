// App-owned map layers: the trail (casing + fading line) and the GPS accuracy circle.
// They are not part of the remote style, so they are (re)added after every `style.load`.
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { alpha, type MapPalette } from "./mapStyle";
import type { FeatureCollection } from "geojson";

export const TRAIL_SOURCE = "st-trail-source";
export const ACCURACY_SOURCE = "st-accuracy-source";
export const OVERLAY_LAYERS = ["st-accuracy-fill", "st-accuracy-line", "st-trail-casing", "st-trail"] as const;

export interface OverlayData {
  /** [lng, lat] pairs, oldest first. */
  trail: [number, number][];
  accuracy: { lng: number; lat: number; metres: number } | null;
}

export function circlePolygon(center: [number, number], radiusInMeters: number, points = 48): [number, number][] {
  const [lng, lat] = center;
  const coords: [number, number][] = [];
  const dx = radiusInMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  const dy = radiusInMeters / 110540;
  for (let i = 0; i <= points; i++) {
    const t = (i / points) * 2 * Math.PI;
    coords.push([lng + dx * Math.cos(t), lat + dy * Math.sin(t)]);
  }
  return coords;
}

function trailGeoJSON(trail: [number, number][]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features:
      trail.length >= 2
        ? [{ type: "Feature", geometry: { type: "LineString", coordinates: trail }, properties: {} }]
        : [],
  };
}

function accuracyGeoJSON(acc: OverlayData["accuracy"]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: acc
      ? [
          {
            type: "Feature",
            geometry: { type: "Polygon", coordinates: [circlePolygon([acc.lng, acc.lat], acc.metres)] },
            properties: {},
          },
        ]
      : [],
  };
}

/**
 * The label block at the top of the basemap: the trail goes under labels (street names stay readable) but
 * above every road/building. NB: some styles put a symbol layer (water names) early, so take the first symbol
 * layer AFTER the last non-symbol basemap layer.
 */
function labelsStartId(map: MapLibreMap): string | undefined {
  try {
    const layers = (map.getStyle?.()?.layers ?? []).filter((l) => !l.id.startsWith("st-"));
    let lastShape = -1;
    layers.forEach((l, i) => {
      if (l.type !== "symbol") lastShape = i;
    });
    return layers[lastShape + 1]?.id;
  } catch {
    return undefined;
  }
}

/** Add the sources/layers if the current style lacks them, then push the latest data. Idempotent. */
export function syncOverlays(map: MapLibreMap, palette: MapPalette, data: OverlayData): void {
  const trailSrc = map.getSource(TRAIL_SOURCE) as GeoJSONSource | undefined | null;
  const accSrc = map.getSource(ACCURACY_SOURCE) as GeoJSONSource | undefined | null;
  if (trailSrc && accSrc) {
    trailSrc.setData(trailGeoJSON(data.trail));
    accSrc.setData(accuracyGeoJSON(data.accuracy));
    return;
  }
  const before = labelsStartId(map);
  if (!accSrc) map.addSource(ACCURACY_SOURCE, { type: "geojson", data: accuracyGeoJSON(data.accuracy) });
  else accSrc.setData(accuracyGeoJSON(data.accuracy));
  if (!trailSrc) {
    // lineMetrics enables line-progress, which drives the fade from old (faint) to recent (solid).
    map.addSource(TRAIL_SOURCE, { type: "geojson", data: trailGeoJSON(data.trail), lineMetrics: true });
  } else trailSrc.setData(trailGeoJSON(data.trail));

  const t = palette.trail;
  if (!map.getLayer("st-accuracy-fill"))
    map.addLayer(
      { id: "st-accuracy-fill", type: "fill", source: ACCURACY_SOURCE, paint: { "fill-color": alpha(t, 0.1) } },
      before,
    );
  if (!map.getLayer("st-accuracy-line"))
    map.addLayer(
      {
        id: "st-accuracy-line",
        type: "line",
        source: ACCURACY_SOURCE,
        paint: { "line-color": alpha(t, 0.35), "line-width": 1 },
      },
      before,
    );
  if (!map.getLayer("st-trail-casing"))
    map.addLayer(
      {
        id: "st-trail-casing",
        type: "line",
        source: TRAIL_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        // map.trail: 4 px line + 2 px `bg` casing each side.
        paint: {
          "line-width": 8,
          "line-gradient": [
            "interpolate",
            ["linear"],
            ["line-progress"],
            0,
            alpha(palette.bg, 0.35),
            1,
            alpha(palette.bg, 0.95),
          ],
        },
      },
      before,
    );
  if (!map.getLayer("st-trail"))
    map.addLayer(
      {
        id: "st-trail",
        type: "line",
        source: TRAIL_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-width": 4,
          "line-gradient": [
            "interpolate",
            ["linear"],
            ["line-progress"],
            0,
            alpha(t, 0.25),
            0.6,
            alpha(t, 0.65),
            1,
            alpha(t, 1),
          ],
        },
      },
      before,
    );
}
