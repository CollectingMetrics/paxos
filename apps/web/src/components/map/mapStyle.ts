// Beacon map style module. This is the ONLY map file allowed to hold raw colours:
// the Beacon fallbacks for the CSS tokens and the two map-only neutrals (water, parks) that have no UI token.
//
// MapLibre paint can't read CSS custom properties, so `readMapPalette` resolves the `--st-*` tokens from
// index.css at runtime (through a probe element that carries the map's colour-scheme, so light-dark tokens
// resolve to the map's theme, not the page's), normalises them to rgba via a 1×1 canvas, and falls back to
// the Beacon values when a token is missing or unreadable (jsdom, older browsers).
import type { StyleSpecification } from "maplibre-gl";

export type MapScheme = "dark" | "light";

export const STYLE_URL: Record<MapScheme, string> = {
  dark: "https://tiles.openfreemap.org/styles/dark",
  light: "https://tiles.openfreemap.org/styles/positron",
};

type Rgba = [number, number, number, number];

export interface MapPalette {
  bg: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  borderStrong: string;
  fg: string;
  fgMuted: string;
  fgSubtle: string;
  trail: string;
  /** Map-only neutrals (no UI token): water, and a teal-tinted park so green space still reads. */
  water: string;
  park: string;
}

/** CSS token → palette key. B2b owns the values in index.css; these names are the contract. */
const TOKENS: Record<Exclude<keyof MapPalette, "water" | "park">, string> = {
  bg: "--st-bg",
  surface: "--st-surface",
  surfaceRaised: "--st-surface-raised",
  border: "--st-border",
  borderStrong: "--st-border-strong",
  fg: "--st-fg",
  fgMuted: "--st-fg-muted",
  fgSubtle: "--st-fg-subtle",
  trail: "--st-map-trail",
};

/** Beacon values: Night for the responder map, Day for the guardian page in a light scheme. */
export const BEACON_FALLBACK: Record<MapScheme, MapPalette> = {
  dark: {
    bg: "#121A26",
    surface: "#18212F",
    surfaceRaised: "#202B3B",
    border: "#2B3747",
    borderStrong: "#5E6E85",
    fg: "#EEF2F7",
    fgMuted: "#A9B4C4",
    fgSubtle: "#8390A6",
    trail: "#8FA8FF",
    water: "#0E1520",
    park: "#13212A",
  },
  light: {
    bg: "#F2F4F7",
    surface: "#FFFFFF",
    surfaceRaised: "#E9EDF2",
    border: "#DCE2EA",
    borderStrong: "#8391A5",
    fg: "#0F1826",
    fgMuted: "#4A5568",
    fgSubtle: "#667085",
    trail: "#3651D4",
    water: "#CFDAE6",
    park: "#E1ECE7",
  },
};

/** Any CSS colour → rgba tuple via canvas (handles oklch/hsl/light-dark results). Null when unavailable. */
function toRgba(css: string): Rgba | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join("") : hex[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(css.trim());
  if (rgb) {
    const a = rgb[4] == null ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return [Math.round(+rgb[1]!), Math.round(+rgb[2]!), Math.round(+rgb[3]!), a];
  }
  try {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = css; // an invalid colour leaves the previous fill in place
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!, a! / 255];
  } catch {
    return null;
  }
}

const rgbaString = ([r, g, b, a]: Rgba) => `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})`;

/** `alpha("#8FA8FF", 0.3)` → "rgba(143, 168, 255, 0.3)". Used for faded trail stops and accuracy fills. */
export function alpha(color: string, a: number): string {
  const c = toRgba(color);
  return c ? rgbaString([c[0], c[1], c[2], c[3] * a]) : color;
}

/** Resolve the Beacon map palette for `scheme` from the live CSS tokens (Beacon fallbacks otherwise). */
export function readMapPalette(scheme: MapScheme): MapPalette {
  const fallback = BEACON_FALLBACK[scheme];
  const out: MapPalette = { ...fallback };
  if (typeof document === "undefined" || !document.body) return out;
  const root = getComputedStyle(document.documentElement);
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none";
  probe.style.colorScheme = scheme;
  document.body.appendChild(probe);
  try {
    for (const [key, name] of Object.entries(TOKENS) as [keyof typeof TOKENS, string][]) {
      // An undefined custom property would make `color` inherit silently, so check it exists first.
      if (!root.getPropertyValue(name).trim()) continue;
      probe.style.color = "";
      probe.style.color = `var(${name})`;
      const computed = getComputedStyle(probe).color;
      if (!computed || computed.includes("var(")) continue;
      const rgba = toRgba(computed);
      if (rgba) out[key] = rgbaString(rgba);
    }
  } finally {
    probe.remove();
  }
  return out;
}

// ── Basemap recolour ───────────────────────────────────────────────────────────────────────────────────
type AnyLayer = StyleSpecification["layers"][number] & {
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
};

/** Colour roles for the basemap, derived from the palette (Night and Day differ only in which neutral). */
function roles(p: MapPalette, scheme: MapScheme) {
  const night = scheme === "dark";
  return {
    land: p.bg,
    water: p.water,
    park: p.park,
    // Night: buildings sit between land and minor roads so streets stay the clearer shape.
    building: night ? alpha(p.surface, 0.55) : p.surfaceRaised,
    buildingLine: night ? p.surfaceRaised : p.border,
    roadMinor: p.surface,
    roadMajor: night ? p.border : p.surface,
    roadCasing: night ? p.bg : p.border,
    rail: night ? p.surfaceRaised : p.border,
    aeroArea: night ? p.surface : p.surfaceRaised,
    runway: night ? p.surfaceRaised : p.surface,
    boundary: alpha(p.borderStrong, 0.6),
    label: p.fgSubtle,
    placeLabel: p.fgMuted,
    halo: alpha(p.bg, 0.9),
  };
}

function recolourLayer(layer: AnyLayer, r: ReturnType<typeof roles>): AnyLayer {
  const id = layer.id;
  const paint: Record<string, unknown> = { ...(layer.paint ?? {}) };
  const layout: Record<string, unknown> | undefined = layer.layout ? { ...layer.layout } : undefined;
  const set = (k: string, v: unknown) => {
    paint[k] = v;
  };

  switch (layer.type) {
    case "background":
      set("background-color", r.land);
      delete paint["background-pattern"];
      break;
    case "fill":
      delete paint["fill-pattern"]; // `wood-pattern` is not in the OpenFreeMap sprite
      if (/water/.test(id)) set("fill-color", r.water);
      else if (/park|wood|grass/.test(id)) set("fill-color", r.park);
      else if (/building/.test(id)) {
        set("fill-color", r.building);
        set("fill-outline-color", r.buildingLine);
      } else if (/aeroway/.test(id)) set("fill-color", r.aeroArea);
      else set("fill-color", r.land); // residential, ice, glacier, piers: no black slabs
      break;
    case "line":
      if (/waterway/.test(id)) set("line-color", r.water);
      else if (/boundary/.test(id)) set("line-color", r.boundary);
      else if (/aeroway/.test(id)) set("line-color", /casing/.test(id) ? r.roadCasing : r.runway);
      else if (/pier/.test(id)) set("line-color", r.land);
      else if (/rail/.test(id)) set("line-color", /dash/.test(id) ? r.land : r.rail);
      else if (/casing/.test(id)) set("line-color", r.roadCasing);
      else if (/motorway|major|trunk|primary/.test(id)) set("line-color", r.roadMajor);
      else set("line-color", r.roadMinor); // minor, path, service, taxiway
      break;
    case "symbol": {
      if (layout && /place|label_(village|town|city)/.test(id) && "icon-image" in layout) {
        delete layout["icon-image"]; // `circle-11` is missing from the sprite; the dots add nothing
      }
      if ("text-color" in paint || layout?.["text-field"]) {
        set("text-color", /place|label_(city|town|country|state)/.test(id) ? r.placeLabel : r.label);
        set("text-halo-color", r.halo);
        set("text-halo-width", 1.2);
      }
      break;
    }
    default:
      break;
  }
  // Positron's shield filters compare a possibly-null `ref_length`; give it a numeric fallback (console noise).
  const filter = (layer as { filter?: unknown }).filter;
  const fixedFilter = filter === undefined ? undefined : numericRefLength(filter);
  return {
    ...layer,
    paint,
    ...(layout ? { layout } : {}),
    ...(fixedFilter !== undefined ? { filter: fixedFilter } : {}),
  } as AnyLayer;
}

function numericRefLength(expr: unknown): unknown {
  if (!Array.isArray(expr)) return expr;
  if (expr.length === 2 && expr[0] === "get" && expr[1] === "ref_length") return ["number", expr, 99];
  return expr.map(numericRefLength);
}

/** Recolour an OpenFreeMap style (dark → Night, positron → Day). Pure: returns a new style object. */
export function beaconBasemap(style: StyleSpecification, scheme: MapScheme, palette: MapPalette): StyleSpecification {
  const r = roles(palette, scheme);
  return {
    ...style,
    name: `SafeTrack Beacon ${scheme === "dark" ? "Night" : "Day"}`,
    layers: style.layers.map((l) => recolourLayer(l as AnyLayer, r)),
  };
}
