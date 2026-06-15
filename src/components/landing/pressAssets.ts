/**
 * Single source of truth for all press kit assets (logos and screenshots).
 * Paths are relative to public/press/. Each asset has a caption for the card.
 */

export interface PressAsset {
  path: string;
  caption: string;
}

export const PRESS_LOGO_ASSETS: PressAsset[] = [
  // 01_horizontal
  { path: "logos/01_horizontal/horizontal_light.png", caption: "Horizontal logo (light)" },
  { path: "logos/01_horizontal/horizontal_dark.png", caption: "Horizontal logo (dark)" },
  { path: "logos/01_horizontal/horizontal_light_framed.png", caption: "Horizontal logo (light, framed)" },
  { path: "logos/01_horizontal/horizontal_dark_framed.png", caption: "Horizontal logo (dark, framed)" },
  // 02_vertical
  { path: "logos/02_vertical/vertical_light.png", caption: "Vertical logo (light)" },
  { path: "logos/02_vertical/vertical_dark.png", caption: "Vertical logo (dark)" },
  { path: "logos/02_vertical/vertical_light_framed.png", caption: "Vertical logo (light, framed)" },
  { path: "logos/02_vertical/vertical_dark_framed.png", caption: "Vertical logo (dark, framed)" },
  // 03_brandmark
  { path: "logos/03_brandmark/brandmark_light.png", caption: "Brandmark (light)" },
  { path: "logos/03_brandmark/brandmark_dark.png", caption: "Brandmark (dark)" },
  { path: "logos/03_brandmark/brandmark_light_framed.png", caption: "Brandmark (light, framed)" },
  { path: "logos/03_brandmark/brandmark_dark_framed.png", caption: "Brandmark (dark, framed)" },
  { path: "logos/03_brandmark/brandmark_light.svg", caption: "Brandmark (light, SVG)" },
  { path: "logos/03_brandmark/brandmark_dark.svg", caption: "Brandmark (dark, SVG)" },
  // 04_wordmark
  { path: "logos/04_wordmark/wordmark_light.png", caption: "Wordmark (light)" },
  { path: "logos/04_wordmark/wordmark_dark.png", caption: "Wordmark (dark)" },
  { path: "logos/04_wordmark/wordmark_light_framed.png", caption: "Wordmark (light, framed)" },
  { path: "logos/04_wordmark/wordmark_dark_framed.png", caption: "Wordmark (dark, framed)" },
  // 05_favicon
  { path: "logos/05_favicon/favicon.png", caption: "Favicon" },
  // 06_app_icon
  { path: "logos/06_app_icon/icon-light.png", caption: "App icon (light)" },
  { path: "logos/06_app_icon/icon-dark.png", caption: "App icon (dark)" },
  { path: "logos/06_app_icon/ios-tinted.png", caption: "iOS icon (tinted)" },
  { path: "logos/06_app_icon/ios-light.png", caption: "iOS icon (light)" },
  { path: "logos/06_app_icon/ios-dark.png", caption: "iOS icon (dark)" },
  { path: "logos/06_app_icon/adaptive-icon.png", caption: "Android adaptive icon" },
];

/** Screenshots: use `.jpg` when serving from remote Storage (e.g. Supabase); paths match bucket objects. */
export const PRESS_SCREENSHOT_ASSETS: PressAsset[] = [
  { path: "screenshots/account-light.jpg", caption: "Account screen (light)" },
  { path: "screenshots/account-dark.jpg", caption: "Account screen (dark)" },
  { path: "screenshots/add-list-light.jpg", caption: "Add list (light)" },
  { path: "screenshots/add-list-dark.jpg", caption: "Add list (dark)" },
  { path: "screenshots/add-stop-light.jpg", caption: "Add stop (light)" },
  { path: "screenshots/add-stop-dark.jpg", caption: "Add stop (dark)" },
  { path: "screenshots/bottom-sheet-light.jpg", caption: "Bottom sheet (light)" },
  { path: "screenshots/bottom-sheet-dark.jpg", caption: "Bottom sheet (dark)" },
  { path: "screenshots/compass-light.jpg", caption: "Compass screen (light)" },
  { path: "screenshots/compass-dark.jpg", caption: "Compass screen (dark)" },
  { path: "screenshots/compass-guide-light.jpg", caption: "Compass with guide (light)" },
  { path: "screenshots/compass-guide-dark.jpg", caption: "Compass with guide (dark)" },
  { path: "screenshots/compass-guide-light-full.jpg", caption: "Compass with guide – full (light)" },
  { path: "screenshots/compass-guide-dark-full.jpg", caption: "Compass with guide – full (dark)" },
  { path: "screenshots/filters-light.jpg", caption: "Filters (light)" },
  { path: "screenshots/filters-dark.jpg", caption: "Filters (dark)" },
  { path: "screenshots/guide-light-01-paris.jpg", caption: "Guide – Paris (light)" },
  { path: "screenshots/guide-dark-01-paris.jpg", caption: "Guide – Paris (dark)" },
  { path: "screenshots/guide-light-01-tokyo.jpg", caption: "Guide – Tokyo (light)" },
  { path: "screenshots/guide-dark-01-tokyo.jpg", caption: "Guide – Tokyo (dark)" },
  { path: "screenshots/guide-light-02.jpg", caption: "Guide view 2 (light)" },
  { path: "screenshots/guide-dark-02.jpg", caption: "Guide view 2 (dark)" },
  { path: "screenshots/guide-light-03.jpg", caption: "Guide view 3 (light)" },
  { path: "screenshots/guide-dark-03.jpg", caption: "Guide view 3 (dark)" },
  { path: "screenshots/guides-card-light.jpg", caption: "Guides card (light)" },
  { path: "screenshots/guides-card-dark.jpg", caption: "Guides card (dark)" },
  { path: "screenshots/guides-list-light.jpg", caption: "Guides list (light)" },
  { path: "screenshots/guides-list-dark.jpg", caption: "Guides list (dark)" },
  { path: "screenshots/list-light.jpg", caption: "Place list (light)" },
  { path: "screenshots/list-dark.jpg", caption: "Place list (dark)" },
  { path: "screenshots/map-light.jpg", caption: "Map (light)" },
  { path: "screenshots/map-dark.jpg", caption: "Map (dark)" },
  { path: "screenshots/navigate-light.jpg", caption: "Navigate / route list (light)" },
  { path: "screenshots/navigate-dark.jpg", caption: "Navigate / route list (dark)" },
  { path: "screenshots/navigate-share-light.jpg", caption: "Navigate share (light)" },
  { path: "screenshots/navigate-share-dark.jpg", caption: "Navigate share (dark)" },
  { path: "screenshots/poi-light-01.jpg", caption: "Place detail 1 (light)" },
  { path: "screenshots/poi-dark-01.jpg", caption: "Place detail 1 (dark)" },
  { path: "screenshots/poi-light-02.jpg", caption: "Place detail 2 (light)" },
  { path: "screenshots/poi-dark-02.jpg", caption: "Place detail 2 (dark)" },
  { path: "screenshots/pois-light.jpg", caption: "Stops list (light)" },
  { path: "screenshots/pois-dark.jpg", caption: "Stops list (dark)" },
  { path: "screenshots/reorder-pois-light.jpg", caption: "Reorder stops (light)" },
  { path: "screenshots/reorder-pois-dark.jpg", caption: "Reorder stops (dark)" },
  { path: "screenshots/save-to-list-light.jpg", caption: "Save to list (light)" },
  { path: "screenshots/save-to-list-dark.jpg", caption: "Save to list (dark)" },
  { path: "screenshots/saved-guides-light.jpg", caption: "Saved guides (light)" },
  { path: "screenshots/saved-guides-dark.jpg", caption: "Saved guides (dark)" },
  { path: "screenshots/saved-places-light.jpg", caption: "Saved places (light)" },
  { path: "screenshots/saved-places-dark.jpg", caption: "Saved places (dark)" },
  { path: "screenshots/search-light.jpg", caption: "Search (light)" },
  { path: "screenshots/search-dark.jpg", caption: "Search (dark)" },
  { path: "screenshots/search-results-light.jpg", caption: "Search results (light)" },
  { path: "screenshots/search-results-dark.jpg", caption: "Search results (dark)" },
  { path: "screenshots/share-route-light.jpg", caption: "Share route (light)" },
  { path: "screenshots/share-route-dark.jpg", caption: "Share route (dark)" },
  { path: "screenshots/stops-light.jpg", caption: "Stops (light)" },
  { path: "screenshots/stops-dark.jpg", caption: "Stops (dark)" },
];
