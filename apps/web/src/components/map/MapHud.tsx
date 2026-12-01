// One grouped map HUD (Map HUD): a single column in the top-right corner holding
// zoom, compass and the follow / fit chip, stacked so nothing can overlap. The other corners are reserved:
// top-left = scale + attribution (MapLibre controls), bottom = the page's own overlays (fix card, sheet).
// Drawn in React with Lucide icons in token colours, so it reads in both schemes.
import { LocateFixed, Maximize, Minus, Navigation2, Plus } from "lucide-react";

const ICON = { size: 20, strokeWidth: 1.75, "aria-hidden": true } as const;

export type HudChip =
  | { kind: "follow"; following: boolean; onClick: () => void }
  | { kind: "fit"; onClick: () => void }
  | null;

interface Props {
  bearing: number;
  pitch: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetNorth: () => void;
  chip: HudChip;
}

export function MapHud({ bearing, pitch, onZoomIn, onZoomOut, onResetNorth, chip }: Props) {
  const rotated = Math.abs(bearing) > 0.5 || pitch > 0.5;
  return (
    <div className="st-hud" data-testid="map-hud">
      <div className="st-hud__group" role="group" aria-label="Map controls">
        <button type="button" className="st-hud__btn" aria-label="Zoom in" title="Zoom in" onClick={onZoomIn}>
          <Plus {...ICON} />
        </button>
        <button type="button" className="st-hud__btn" aria-label="Zoom out" title="Zoom out" onClick={onZoomOut}>
          <Minus {...ICON} />
        </button>
        <button
          type="button"
          className={`st-hud__btn${rotated ? " is-rotated" : ""}`}
          aria-label="Reset map to north"
          title="Reset to north"
          onClick={onResetNorth}
        >
          <Navigation2 {...ICON} style={{ transform: `rotate(${-bearing}deg)` }} />
        </button>
      </div>

      {chip?.kind === "follow" && (
        <button
          type="button"
          className={`st-hud__chip${chip.following ? "" : " st-hud__chip--action"}`}
          aria-pressed={chip.following}
          onClick={chip.onClick}
        >
          <LocateFixed {...ICON} size={16} />
          {chip.following ? "Following" : "Re-centre"}
        </button>
      )}
      {chip?.kind === "fit" && (
        <button type="button" className="st-hud__chip st-hud__chip--action" onClick={chip.onClick}>
          <Maximize {...ICON} size={16} />
          Fit alerts
        </button>
      )}
    </div>
  );
}
