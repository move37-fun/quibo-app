/**
 * WCAG contrast utilities for theme color pairs.
 *
 * Use to verify that foreground/background pairs (e.g. onPrimary on primary)
 * meet accessibility targets. Formulas: https://www.w3.org/WAI/GL/wiki/Contrast_ratio
 */

/** WCAG 2.1 level AA (normal text 4.5:1, large text 3:1). AAA is 7:1 and 4.5:1. */
export const WCAG = {
  aa: { normal: 4.5, large: 3 },
  aaa: { normal: 7, large: 4.5 },
} as const;

/**
 * Parse hex color to 0–255 RGB. Supports #RGB and #RRGGBB.
 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.replace(/^#/, "").match(/^([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const s = m[1];
  if (s.length === 3) {
    return {
      r: parseInt(s[0] + s[0], 16),
      g: parseInt(s[1] + s[1], 16),
      b: parseInt(s[2] + s[2], 16),
    };
  }
  return {
    r: parseInt(s.slice(0, 2), 16),
    g: parseInt(s.slice(2, 4), 16),
    b: parseInt(s.slice(4, 6), 16),
  };
}

/**
 * Relative luminance (0–1) per WCAG. sRGB linearization applied to each channel.
 */
export function relativeLuminance(hex: string): number | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const linear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const r = linear(rgb.r / 255);
  const g = linear(rgb.g / 255);
  const b = linear(rgb.b / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Contrast ratio (1–21) between two colors. Lighter first or second; order does not matter.
 */
export function contrastRatio(foreground: string, background: string): number | null {
  const L1 = relativeLuminance(foreground);
  const L2 = relativeLuminance(background);
  if (L1 == null || L2 == null) return null;
  const [light, dark] = L1 >= L2 ? [L1, L2] : [L2, L1];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Whether the pair meets WCAG level for the given text size.
 * @param largeText - true for 18pt+ or 14pt+ bold (use WCAG large-text ratio).
 */
export function meetsWcag(
  foreground: string,
  background: string,
  level: keyof typeof WCAG = "aa",
  largeText = false
): boolean {
  const ratio = contrastRatio(foreground, background);
  if (ratio == null) return false;
  const min = WCAG[level][largeText ? "large" : "normal"];
  return ratio >= min;
}
