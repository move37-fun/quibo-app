/**
 * Brand theme — single source of truth for colour, derived from the Quibo
 * logo via Material Theme Builder.
 *
 * Provenance: [config/material-theme.json](./material-theme.json)
 * (seed #F7B135; cores: primary amber #F7B135, secondary pink #D40D55,
 * tertiary green #1D9E75). The logo is an amber→pink gradient swirl, so that
 * gradient is the app's signature (see BRAND_GRADIENT and `.tb-glow`).
 *
 * These tokens are mirrored as CSS variables in `app/globals.css` (Tailwind v4
 * `@theme`) — keep the two in sync. JS/TSX should read from here (e.g. the
 * `<meta name="theme-color">` value, or any inline styling); CSS reads the
 * `@theme` variables. When you change a colour, change it in BOTH places.
 */

/** The two logo stops — used for the brand gradient. */
export const BRAND = {
  amber: "#F7B135", // primary / seed
  pink: "#D40D55", // secondary
  green: "#1D9E75", // tertiary
} as const;

/** The logo gradient (amber → pink), used for the wordmark mark and glows. */
export const BRAND_GRADIENT = `linear-gradient(120deg, ${BRAND.amber}, ${BRAND.pink})`;

/**
 * The three on-brand accents a trade page can use. Every per-trade accent is
 * one of these three — the brand only supports three strong hues, so trades
 * cycle through them rather than introducing off-brand colours.
 *
 * - `value` is the accent fill (buttons, check chips, hazard stripes).
 * - `ink` is the readable text/icon colour to place ON that fill.
 * - `text` is a darker variant for using the accent AS text/border/icon on the
 *   light canvas (vivid amber/green are illegible as text on cream).
 */
export const ACCENTS = {
  amber: { value: BRAND.amber, ink: "#2B1D00", text: "#8A5A00" },
  pink: { value: BRAND.pink, ink: "#FFFFFF", text: "#B0003F" },
  green: { value: BRAND.green, ink: "#FFFFFF", text: "#0C6B4B" },
} as const;

export type AccentName = keyof typeof ACCENTS;

/**
 * Surface + text neutrals. The default theme is LIGHT: a warm cream canvas with
 * white cards. Values come from the Material light scheme + core neutral, so
 * the whole palette traces back to the logo.
 */
export const SURFACE = {
  /** Warm cream page background (Material light `background`). */
  canvas: "#FFF8F3",
  /** Primary text (Material light `onBackground`). */
  ink: "#201B13",
  /** Muted panel / photo-placeholder surface. */
  inkSoft: "#F1E7D7",
  /** White card surface. */
  paper: "#FFFFFF",
  /** Dim card surface for inset rows + input borders. */
  paperDim: "#F3EADD",
  /** Muted body text on cards (Material core `neutral`). */
  slate: "#6C757D",
  /** Secondary text on the canvas. */
  slateLight: "#5B6470",
  /** Hairline border on light surfaces. */
  border: "#E8DCCB",
  /** Semantic error, darkened for contrast on light (core `error` #E5383B). */
  error: "#C0322F",
} as const;

/** The single colour used for the browser theme bar / PWA chrome. */
export const THEME_COLOR = SURFACE.canvas;
