/**
 * Brand theme — single source of truth for colour, derived from the Quibo
 * logo via Material Theme Builder.
 *
 * Provenance: [config/material-theme.json](./material-theme.json)
 * (seed #F7B135; cores: primary amber #F7B135, secondary pink #D40D55,
 * tertiary green #1D9E75). The logo is an amber→pink gradient swirl, so that
 * gradient is the app's signature (see BRAND_GRADIENT and `.tb-glow`). The
 * tertiary green also marks completed cost groups with a light tint.
 *
 * These values are mirrored by the shadcn token layer in `app/globals.css`
 * (the `:root` CSS variables + `@theme inline` map) — amber is `--primary`,
 * the canvas is `--background`, etc. Keep the two in sync. JS/TSX reads from
 * here (e.g. the `<meta name="theme-color">` value, the brand gradient); CSS /
 * components read the shadcn tokens. When you change a colour, change BOTH.
 */

/** Brand colours: amber and pink make the logo gradient; green marks completion. */
export const BRAND = {
  amber: "#F7B135", // primary / seed
  pink: "#D40D55", // secondary
  green: "#1D9E75", // tertiary
} as const;

/** The logo gradient (amber → pink), used for the wordmark mark and glows. */
export const BRAND_GRADIENT = `linear-gradient(120deg, ${BRAND.amber}, ${BRAND.pink})`;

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
  /** Muted panel surface. */
  inkSoft: "#F1E7D7",
  /** White card surface. */
  paper: "#FFFFFF",
  /** Admin sidebar surface, matching --sidebar in the light theme. */
  sidebar: "#FFFDF9",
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

/** Admin-only surfaces using the existing Quibo palette, mirrored in app/globals.css.
 * Cards and overlays share the canvas; only the sidebar has a separate surface.
 * Muted remains available for tabs, hover states, charts and semantic badges/buttons.
 */
export const ADMIN_SURFACE = {
  light: {
    canvas: SURFACE.canvas,
    ink: SURFACE.ink,
    muted: SURFACE.paperDim,
    mutedInk: SURFACE.slate,
    border: SURFACE.border,
    sidebar: SURFACE.sidebar,
    ring: "#B17307",
    error: SURFACE.error,
  },
  dark: {
    canvas: "#1A160F",
    ink: "#F5EDE1",
    muted: "#2E281D",
    mutedInk: "#B7AD9B",
    border: "#38301F",
    sidebar: "#221D15",
    ring: "#F7B135",
    error: "#E5645F",
  },
} as const;
