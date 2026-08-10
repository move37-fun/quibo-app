/**
 * The focus ring must be visible.
 *
 * `--ring` used to be an alias of `--primary` — the brand amber #F7B135 — which on this
 * app's light surfaces computes to 1.86:1 against a white card. WCAG 2.2 SC 1.4.11
 * (Non-text Contrast, level AA) requires 3:1 for the visual indicator that identifies a
 * component's state, and a focus ring is the canonical example. So a keyboard user had
 * no usable focus indicator anywhere in the app: `--ring` is consumed by 18 files,
 * every interactive primitive among them (button, input, select, checkbox,
 * radio-group, segmented-radio, switch, tabs, textarea, accordion, badge, calendar,
 * input-group, item).
 *
 * This asserts the RATIO rather than a hex literal on purpose. A test pinning
 * `--ring: #b17307` would pass for a value nobody can see the moment the surface
 * colours move; this one keeps meaning the same thing. It reads the real stylesheet,
 * so it also fails if someone re-aliases `--ring` back to `--primary`.
 *
 * Scope: the SOLID ring is what carries compliance — `border-ring` at full opacity.
 * The `ring-3 ring-ring/50` halo the registry pairs it with is a soft glow at half
 * alpha and is not, on its own, a 3:1 indicator; it is decoration on top of the
 * compliant border, which is why it is not asserted here.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");

/** WCAG 2.x SC 1.4.11 — non-text contrast, level AA. */
const MIN_NON_TEXT_CONTRAST = 3;

/**
 * The `:root` (light) and `.dark` custom-property blocks. Dark mode is admin-only here,
 * but it ships, so it is held to the same bar.
 */
function themeBlock(selector: string): string {
  const start = CSS.indexOf(`${selector} {`);
  if (start === -1)
    throw new Error(`No "${selector} {" block in app/globals.css`);
  const end = CSS.indexOf("\n}", start);
  if (end === -1) throw new Error(`Unterminated "${selector}" block`);
  return CSS.slice(start, end);
}

function token(block: string, name: string): string {
  const match = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  if (!match) throw new Error(`No --${name} hex in that block`);
  return match[1];
}

/** sRGB → relative luminance, per the WCAG definition. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("focus ring contrast (WCAG 1.4.11)", () => {
  // Both surfaces a focused control can sit on: white cards and the cream canvas.
  for (const theme of [":root", ".dark"] as const) {
    for (const surface of ["card", "background"] as const) {
      it(`${theme} — ring against --${surface} clears ${MIN_NON_TEXT_CONTRAST}:1`, () => {
        const block = themeBlock(theme);
        const ratio = contrast(token(block, "ring"), token(block, surface));
        expect(ratio).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
      });
    }
  }

  it("keeps the ring on the brand hue rather than inventing a colour", () => {
    // The fix darkens the amber; it does not replace it. Anchoring the hue stops a
    // future "just make it black" from quietly leaving the design system.
    const ring = token(themeBlock(":root"), "ring");
    const [r, g, b] = [1, 3, 5].map(
      (i) => Number.parseInt(ring.slice(i, i + 2), 16) / 255,
    );
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    // Hue in degrees; the brand amber #F7B135 sits at 38.4°.
    const hue = (60 * (((g - b) / (max - min) + 6) % 6) + 360) % 360;
    expect(max).toBe(r);
    expect(hue).toBeGreaterThan(30);
    expect(hue).toBeLessThan(46);
  });
});
