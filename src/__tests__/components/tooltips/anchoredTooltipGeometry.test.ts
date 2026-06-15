import {
  computeAnchoredTooltipPosition,
  snapToLayoutGrid,
  TOOLTIP_LAYOUT_GRID_STEP,
  type AnchorRect,
} from "../../../components/tooltips/anchoredTooltipGeometry";

describe("snapToLayoutGrid", () => {
  it("snaps to 8dp grid (nearest multiple)", () => {
    expect(snapToLayoutGrid(10)).toBe(8);
    expect(snapToLayoutGrid(11)).toBe(8);
    expect(snapToLayoutGrid(12)).toBe(16);
    expect(snapToLayoutGrid(68)).toBe(72);
    expect(snapToLayoutGrid(64)).toBe(64);
  });

  it("uses TOOLTIP_LAYOUT_GRID_STEP by default", () => {
    expect(TOOLTIP_LAYOUT_GRID_STEP).toBe(8);
  });
});

describe("computeAnchoredTooltipPosition", () => {
  const anchor: AnchorRect = { x: 20, y: 400, width: 40, height: 40 };
  const tooltip = { width: 200, height: 100 };
  const windowWidth = 400;
  const windowHeight = 800;
  const safeArea = { top: 44, bottom: 34, left: 0, right: 0 };
  const gap = 4;

  it("places plain tooltip to the right of the anchor when there is room", () => {
    const { left, top, placement } = computeAnchoredTooltipPosition({
      anchor,
      tooltip,
      windowWidth,
      windowHeight,
      safeArea,
      preferredPlacement: "right",
      gap,
      edgeMargin: 8,
    });
    expect(placement).toBe("right");
    expect(left).toBe(20 + 40 + gap);
    expect(top).toBe(snapToLayoutGrid(400 + (40 - 100) / 2));
  });

  it("falls back to left when right would overflow", () => {
    const narrowAnchor: AnchorRect = { x: 300, y: 100, width: 40, height: 40 };
    const { placement, left } = computeAnchoredTooltipPosition({
      anchor: narrowAnchor,
      tooltip,
      windowWidth,
      windowHeight,
      safeArea,
      preferredPlacement: "right",
      gap,
      edgeMargin: 8,
    });
    expect(placement).toBe("left");
    const rawLeft = narrowAnchor.x - gap - tooltip.width;
    expect(left).toBe(snapToLayoutGrid(rawLeft));
    expect(left).toBeLessThan(narrowAnchor.x);
  });

  it("places bottomEnd below anchor with trailing alignment in LTR", () => {
    const a: AnchorRect = { x: 300, y: 400, width: 40, height: 40 };
    const { left, top, placement } = computeAnchoredTooltipPosition({
      anchor: a,
      tooltip,
      windowWidth,
      windowHeight,
      safeArea,
      preferredPlacement: "bottomEnd",
      gap,
      edgeMargin: 8,
    });
    expect(placement).toBe("bottomEnd");
    const rawLeft = a.x + a.width - tooltip.width;
    const rawTop = a.y + a.height + gap;
    expect(left).toBe(snapToLayoutGrid(rawLeft));
    expect(top).toBe(snapToLayoutGrid(rawTop));
    expect(left).toBe(144);
    expect(top).toBe(448);
  });
});
