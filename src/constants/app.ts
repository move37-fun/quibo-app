/**
 * App-wide constants (web and native).
 * Used for canonical URLs, OG image, and any single source of truth for the public app.
 */

/** Public URL of the app/website (e.g. https://quibo.co.uk). Set EXPO_PUBLIC_APP_URL for overrides. */
export const APP_PUBLIC_URL =
  (typeof process !== "undefined" && process.env?.EXPO_PUBLIC_APP_URL) ||
  "https://quibo.co.uk";

/**
 * Path to the Open Graph image (served from public/ at build time).
 * File: public/og.png (recommended 1200×630).
 */
export const OG_IMAGE_PATH = "/og.png";

/** Full URL for og:image and twitter:image (must be absolute). */
export const OG_IMAGE_URL = `${APP_PUBLIC_URL}${OG_IMAGE_PATH}`;

