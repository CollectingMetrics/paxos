import { lazy, Suspense, type ComponentProps } from "react";
import type { LiveMap as LiveMapType } from "./LiveMap";

// MapLibre (~285 kB gz) loads after the page's text is on screen, so a page's
// status/end screens paint without waiting for the map library. Same props as LiveMap.
const LiveMap = lazy(() => import("./LiveMap").then((m) => ({ default: m.LiveMap })));

export function LazyLiveMap(props: ComponentProps<typeof LiveMapType>) {
  return (
    <Suspense fallback={<div aria-hidden className={`${props.className ?? "h-full w-full"} bg-surface`} />}>
      <LiveMap {...props} />
    </Suspense>
  );
}
