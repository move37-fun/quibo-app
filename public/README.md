# Public static files (web)

Files in this folder are copied as-is into the **dist** output when you run `npx expo export --platform web`. They are served from the site root.

## Open Graph image

- **File:** `og.png`
- **Purpose:** Preview image when the site is shared (e.g. Twitter, Facebook, LinkedIn, Slack).
- **Recommended size:** 1200×630 px.
- **Usage:** Add `og.png` to this folder. The app’s meta tags (in `src/app/_layout.tsx`) reference `/og.png`; the canonical URL is built from `EXPO_PUBLIC_APP_URL` (default `https://wandr.guide`).

If `og.png` is missing, link previews will show no image until you add it.

## Press kit

- **Source:** `public/press/` — logos, screenshots, overview.txt.
- **Zip:** Built by `npm run build:press-kit` → `scripts/out/wandr-press-kit.zip`. Upload to Supabase Storage (`press-kit` bucket) and set `EXPO_PUBLIC_PRESS_KIT_URL` in env. The press page uses this URL; the zip is not bundled into the web deploy.
- **Fallback:** If `EXPO_PUBLIC_PRESS_KIT_URL` is unset, the press page uses `/wandr-press-kit.zip` (legacy) or offers "Request via email".
