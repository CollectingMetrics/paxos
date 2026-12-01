// Camera rules: fit all open incidents on load, never zoom past 17 on a fit,
// and never fit the whole world because one alert is on another continent.

export interface LatLng {
  lat: number;
  lng: number;
}

export const FIT_MAX_ZOOM = 17;
export const SINGLE_POINT_ZOOM = 15;
/** Points further than this from the busiest point are left out of an automatic fit. */
export const CLUSTER_RADIUS_KM = 75;

export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * The points worth fitting: everything if they lie within one city-sized area, otherwise the
 * densest group (ties go to the earliest point, i.e. the list's own priority order).
 */
export function sensibleCluster<T extends LatLng>(points: T[], radiusKm = CLUSTER_RADIUS_KM): T[] {
  if (points.length <= 1) return points;
  let best = 0;
  let bestCount = -1;
  points.forEach((p, i) => {
    const count = points.reduce((n, q) => n + (distanceKm(p, q) <= radiusKm ? 1 : 0), 0);
    if (count > bestCount) {
      bestCount = count;
      best = i;
    }
  });
  if (bestCount === points.length) return points;
  const anchor = points[best]!;
  return points.filter((q) => distanceKm(anchor, q) <= radiusKm);
}

export const clampZoom = (z: number, min = SINGLE_POINT_ZOOM, max = FIT_MAX_ZOOM) =>
  Math.min(Math.max(Number.isFinite(z) ? z : min, min), max);

/** Base fit padding: clear of the HUD column (top-right) and the corner chips. */
export const FIT_PADDING = { top: 64, right: 72, bottom: 64, left: 64 };

/**
 * Padding measured from the live corners: below the top-left scale/attribution stack (two lines on a phone)
 * and left of the HUD column, shrunk proportionally when the map is too small to honour it.
 */
export function fitPadding(container: HTMLElement | null) {
  const pad = { ...FIT_PADDING };
  if (!container) return pad;
  const box = container.getBoundingClientRect();
  if (!box.width || !box.height) return pad;
  const tl = container.querySelector(".maplibregl-ctrl-top-left")?.getBoundingClientRect();
  if (tl && tl.height) pad.top = Math.max(pad.top, Math.round(tl.bottom - box.top) + 24);
  const hud = container.parentElement?.querySelector(".st-hud__group")?.getBoundingClientRect();
  if (hud && hud.width) pad.right = Math.max(pad.right, Math.round(box.right - hud.left) + 24);
  const fitV = (box.height - 48) / (pad.top + pad.bottom);
  const fitH = (box.width - 48) / (pad.left + pad.right);
  const k = Math.min(1, fitV, fitH);
  return {
    top: Math.round(pad.top * k),
    right: Math.round(pad.right * k),
    bottom: Math.round(pad.bottom * k),
    left: Math.round(pad.left * k),
  };
}
