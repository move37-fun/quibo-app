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
 * `ink` is the readable text/icon colour to place ON the accent.
 */
export const ACCENTS = {
  amber: { value: BRAND.amber, ink: "#2B1D00" },
  pink: { value: BRAND.pink, ink: "#FFFFFF" },
  green: { value: BRAND.green, ink: "#FFFFFF" },
} as const;

export type AccentName = keyof typeof ACCENTS;

/**
 * Surface + text neutrals. We keep a premium dark canvas with light cards;
 * values come straight from the Material export (dark scheme background and
 * the core neutral), so the whole palette traces back to the logo.
 */
export const SURFACE = {
  /** Warm near-black canvas (Material dark `background`). */
  ink: "#18130B",
  /** Raised panels on the dark canvas (warm step up from `ink`). */
  inkSoft: "#241C12",
  /** Warm off-white card surface (Material light `background`). */
  paper: "#FFF8F3",
  /** Dim card surface for inset rows. */
  paperDim: "#F0E7D8",
  /** Muted body text on light surfaces (Material core `neutral`). */
  slate: "#6C757D",
  /** Muted text on the dark canvas (Material `neutral` 80). */
  slateLight: "#C8C6C6",
  /** Semantic error (Material core `error`). */
  error: "#E5383B",
} as const;

/** The single colour used for the browser theme bar / PWA chrome. */
export const THEME_COLOR = SURFACE.ink;
