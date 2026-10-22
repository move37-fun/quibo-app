import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import captures from "@/docs/evidence/hmrc-live-captures.json";
import { HMRC_LIVE_HIGHLIGHTS } from "./hmrc-live-highlights";

it("highlights every live capture at its original dimensions without changing the raw files", () => {
  const names = new Set<string>();
  for (const capture of captures) {
    const parts = capture.file.split("/");
    const name = parts.at(-1)?.replace(/\.png$/, "");
    const view = parts.at(-2) === "desktop_views" ? "desktop" : "mobile";
    expect(name).toBeTruthy();
    if (!name) continue;
    names.add(name);
    const highlight = HMRC_LIVE_HIGHLIGHTS[name]?.[view];
    expect(highlight, `${name} ${view} has a highlight`).toBeDefined();
    const bytes = readFileSync(capture.file);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      capture.sha256,
    );
    expect(highlight.width).toBe(bytes.readUInt32BE(16));
    expect(highlight.height).toBe(bytes.readUInt32BE(20));
    expect(highlight.areas.length).toBeGreaterThan(0);
    for (const [x, y, width, height] of highlight.areas) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
      expect(x + width).toBeLessThanOrEqual(highlight.width);
      expect(y + height).toBeLessThanOrEqual(highlight.height);
    }
  }
  expect(Object.keys(HMRC_LIVE_HIGHLIGHTS).sort()).toEqual([...names].sort());
});
