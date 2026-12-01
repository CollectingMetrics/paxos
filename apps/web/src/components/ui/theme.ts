import { useEffect, useSyncExternalStore } from "react";

export type ThemeMode = "dark" | "light" | "system";

const query = () => window.matchMedia("(prefers-color-scheme: light)");

function subscribe(fn: () => void) {
  const mq = query();
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
}

/** The system's resolved scheme (live). */
export function useSystemScheme(): "dark" | "light" {
  return useSyncExternalStore(
    subscribe,
    () => (query().matches ? "light" : "dark"),
    () => "dark",
  );
}

/** Resolve a mode to the scheme actually shown (for things CSS can't reach, like map tile URLs). */
export function useResolvedScheme(mode: ThemeMode): "dark" | "light" {
  const system = useSystemScheme();
  return mode === "system" ? system : mode;
}

/** Keep <meta name="theme-color"> equal to the canvas colour the user actually sees. */
function syncThemeColor() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.body).backgroundColor;
}

/**
 * The responder surfaces are dark; the guardian page follows the system (people read it outdoors).
 * Sets `data-theme` on <html> while the calling page is mounted, then restores dark.
 */
export function useDocumentTheme(mode: ThemeMode) {
  const resolved = useResolvedScheme(mode);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = mode;
    syncThemeColor();
    return () => {
      root.dataset.theme = "dark";
      syncThemeColor();
    };
  }, [mode, resolved]);
  return resolved;
}
