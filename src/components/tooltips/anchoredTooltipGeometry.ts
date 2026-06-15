/**
 * Window-space positioning for anchored tooltips (Material 3–aligned).
 *
 * - Rich defaults prefer **below + trailing** (`bottomEnd` in LTR); see
 *   https://m3.material.io/components/tooltips/specs
 * - **4dp** gap from anchor to tooltip is supplied by callers (e.g. `spacing.xs`).
 * - After a position fits, **snap** `left`/`top` to an **8dp** grid, then clamp again to the safe
 *   rectangle (approximates M3 nudge increments when avoiding screen edges).
 */

import { I18nManager } from "react-native";

export type TooltipPlacement =
  | "bottomEnd"
  | "bottomStart"
  | "topEnd"
  | "topStart"
  | "right"
  | "left"
  | "top"
  | "bottom";

export interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TooltipSize {
  width: number;
  height: number;
}

export interface SafeAreaMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Fallback order: below trailing first (rich default), then flips, then side / legacy centered. */
const PLACEMENT_FALLBACK_CHAIN: TooltipPlacement[] = [
  "bottomEnd",
  "bottomStart",
  "topEnd",
  "topStart",
  "right",
  "left",
  "top",
  "bottom",
];

export const TOOLTIP_LAYOUT_GRID_STEP = 8;

function placementCandidates(preferred: TooltipPlacement): TooltipPlacement[] {
  const i = PLACEMENT_FALLBACK_CHAIN.indexOf(preferred);
  if (i >= 0) {
    return [
      ...PLACEMENT_FALLBACK_CHAIN.slice(i),
      ...PLACEMENT_FALLBACK_CHAIN.slice(0, i),
    ];
  }
  return [
    preferred,
    ...PLACEMENT_FALLBACK_CHAIN.filter((p) => p !== preferred),
  ];
}

function fits(
  left: number,
  top: number,
  tw: number,
  th: number,
  minL: number,
  minT: number,
  maxR: number,
  maxB: number,
): boolean {
  return (
    left >= minL &&
    top >= minT &&
    left + tw <= maxR &&
    top + th <= maxB
  );
}

/** Side placements may extend past the anchor vertically (M3); only block true overlap for stack placements. */
function shouldRejectAnchorOverlap(placement: TooltipPlacement): boolean {
  return placement !== "right" && placement !== "left";
}

function overlapsAnchor(
  left: number,
  top: number,
  tw: number,
  th: number,
  anchor: AnchorRect,
): boolean {
  const ar = anchor.x + anchor.width;
  const ab = anchor.y + anchor.height;
  const tr = left + tw;
  const tb = top + th;
  const noOverlap =
    tr <= anchor.x || left >= ar || tb <= anchor.y || top >= ab;
  return !noOverlap;
}

function isRtl(): boolean {
  return I18nManager.isRTL === true;
}

function positionForPlacement(
  placement: TooltipPlacement,
  anchor: AnchorRect,
  tw: number,
  th: number,
  gap: number,
): { left: number; top: number } {
  const rtl = isRtl();
  switch (placement) {
    case "bottomEnd":
      if (rtl) {
        return {
          left: anchor.x,
          top: anchor.y + anchor.height + gap,
        };
      }
      return {
        left: anchor.x + anchor.width - tw,
        top: anchor.y + anchor.height + gap,
      };
    case "bottomStart":
      if (rtl) {
        return {
          left: anchor.x + anchor.width - tw,
          top: anchor.y + anchor.height + gap,
        };
      }
      return {
        left: anchor.x,
        top: anchor.y + anchor.height + gap,
      };
    case "topEnd":
      if (rtl) {
        return {
          left: anchor.x,
          top: anchor.y - gap - th,
        };
      }
      return {
        left: anchor.x + anchor.width - tw,
        top: anchor.y - gap - th,
      };
    case "topStart":
      if (rtl) {
        return {
          left: anchor.x + anchor.width - tw,
          top: anchor.y - gap - th,
        };
      }
      return {
        left: anchor.x,
        top: anchor.y - gap - th,
      };
    case "right":
      return {
        left: anchor.x + anchor.width + gap,
        top: anchor.y + (anchor.height - th) / 2,
      };
    case "left":
      return {
        left: anchor.x - gap - tw,
        top: anchor.y + (anchor.height - th) / 2,
      };
    case "top":
      return {
        left: anchor.x + (anchor.width - tw) / 2,
        top: anchor.y - gap - th,
      };
    case "bottom":
      return {
        left: anchor.x + (anchor.width - tw) / 2,
        top: anchor.y + anchor.height + gap,
      };
    default:
      return {
        left: anchor.x + anchor.width + gap,
        top: anchor.y + (anchor.height - th) / 2,
      };
  }
}

function clamp(
  left: number,
  top: number,
  tw: number,
  th: number,
  minL: number,
  minT: number,
  maxR: number,
  maxB: number,
): { left: number; top: number } {
  const maxLeft = Math.max(minL, maxR - tw);
  const maxTop = Math.max(minT, maxB - th);
  return {
    left: Math.min(Math.max(left, minL), maxLeft),
    top: Math.min(Math.max(top, minT), maxTop),
  };
}

/**
 * Snap to M3-style layout increment (default 8dp), then callers clamp to safe bounds.
 */
export function snapToLayoutGrid(
  value: number,
  step: number = TOOLTIP_LAYOUT_GRID_STEP,
): number {
  if (!Number.isFinite(value) || step <= 0) return value;
  return Math.round(value / step) * step;
}

function snapAndClamp(
  left: number,
  top: number,
  tw: number,
  th: number,
  minL: number,
  minT: number,
  maxR: number,
  maxB: number,
): { left: number; top: number } {
  const snappedL = snapToLayoutGrid(left);
  const snappedT = snapToLayoutGrid(top);
  return clamp(snappedL, snappedT, tw, th, minL, minT, maxR, maxB);
}

/**
 * Returns window coordinates for the tooltip container (top-left) and which placement was used.
 */
export function computeAnchoredTooltipPosition(input: {
  anchor: AnchorRect;
  tooltip: TooltipSize;
  windowWidth: number;
  windowHeight: number;
  safeArea: SafeAreaMargins;
  preferredPlacement: TooltipPlacement;
  gap: number;
  edgeMargin: number;
}): { left: number; top: number; placement: TooltipPlacement } {
  const {
    anchor,
    tooltip,
    windowWidth,
    windowHeight,
    safeArea,
    preferredPlacement,
    gap,
    edgeMargin,
  } = input;
  const tw = Math.max(tooltip.width, 1);
  const th = Math.max(tooltip.height, 1);

  const minL = safeArea.left + edgeMargin;
  const minT = safeArea.top + edgeMargin;
  const maxR = windowWidth - safeArea.right - edgeMargin;
  const maxB = windowHeight - safeArea.bottom - edgeMargin;

  for (const p of placementCandidates(preferredPlacement)) {
    const { left, top } = positionForPlacement(p, anchor, tw, th, gap);
    if (
      shouldRejectAnchorOverlap(p) &&
      overlapsAnchor(left, top, tw, th, anchor)
    ) {
      continue;
    }
    if (fits(left, top, tw, th, minL, minT, maxR, maxB)) {
      const snapped = snapAndClamp(left, top, tw, th, minL, minT, maxR, maxB);
      return { left: snapped.left, top: snapped.top, placement: p };
    }
  }

  const primary = positionForPlacement(
    preferredPlacement,
    anchor,
    tw,
    th,
    gap,
  );
  const clamped = clamp(
    primary.left,
    primary.top,
    tw,
    th,
    minL,
    minT,
    maxR,
    maxB,
  );
  const snapped = snapAndClamp(
    clamped.left,
    clamped.top,
    tw,
    th,
    minL,
    minT,
    maxR,
    maxB,
  );
  return {
    left: snapped.left,
    top: snapped.top,
    placement: preferredPlacement,
  };
}
