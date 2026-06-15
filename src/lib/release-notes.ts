/**
 * Release notes for the marketing web changelog (`/changelog`).
 *
 * **Typical use:** One row per shipped marketing semver (`expo.version`), newest first; see
 * `.cursor/rules/release-notes.mdc`. The public changelog may be trimmed to a single launch story during
 * prelaunch; restore additional rows when publishing version history again.
 *
 * **Web visibility:** Omit `showOnWeb` to show on the web changelog (default). Set `showOnWeb: false` only
 * for rows that should not appear on the marketing changelog.
 */

export interface ReleaseNoteEntry {
  date: string;
  /** Marketing semver string, e.g. "1.0.5" — must match `expo.version` for that release. */
  title: string;
  /** User-facing copy; multi-line strings render as separate lines on the web (e.g. bullets with \\n). */
  description: string;
  /** If set, show "Learn more" button on web changelog linking to this URL or path. */
  learnMoreHref?: string;
  /** When false, entry is hidden from the web changelog (store/TestFlight-only). Default: shown on web. */
  showOnWeb?: boolean;
  /** Optional short line for App Store / Play Store if different from description. */
  storeSummary?: string;
}

/** All release note entries (newest first). */
export const RELEASE_NOTE_ENTRIES: ReleaseNoteEntry[] = [
  {
    date: "May 2026",
    title: "1.0.30",
    description:
      "Improved: On Android, the standard map uses MapTiler Streets v4 and switches to a dark basemap when you use dark appearance (or system dark mode).\nImproved: Satellite map style is unchanged in dark mode.",
    showOnWeb: false,
  },
  {
    date: "May 2026",
    title: "1.0.29",
    description:
      "Improved: Compass, stop lists, and Navigate now share one walking distance and time model—computed on device from map straight-line segments with a typical detour factor (about 1.28×) at about 5 km/h, plus your ETA buffer—so labels stay consistent without network routing.\nNew: Tap the help icon next to walking estimates where shown for a short explanation (Material tooltips).\nImproved: Auto-sort reorders the whole itinerary using the same walking-time assumptions, including fairer handling when several stops tie on distance.\nRemoved: The old “compass distance mode” preference; the unified estimate replaces separate straight-line vs routed display options.",
    showOnWeb: false,
  },
  {
    date: "April 2026",
    title: "1.0.25",
    description:
      "New: Compass navigation now tracks visited stops and keeps upcoming stops prioritized so route progress stays clear.\nNew: In the stop list and map sheet, you can explicitly retarget to any stop in your itinerary, including already visited stops.\nImproved: Toolbar arrows now follow the full stop sequence while auto-targeting still advances to the next unvisited stop.",
    showOnWeb: false,
  },
  {
    date: "April 2026",
    title: "1.0.20",
    description:
      "New: Preferences → Navigation → Compass distance—choose walking route length (when routing data exists) or straight-line distance on the compass, aligned with how search shows distance.\nNew: After you arrive at a stop, add another place to your route from the compass without leaving navigation.\nHelp: Maps & navigation explains the distance modes and how to match search-style numbers on the compass.",
    showOnWeb: false,
  },
  {
    date: "April 2026",
    title: "1.0.19",
    description:
      "Search results and compass now show the street name alongside city and country for a more precise address at a glance.\nThe system prompt for photo access now explains how Wandr uses images you choose—for your profile, guide covers, and place photos.",
    showOnWeb: false,
  },
  {
    date: "April 2026",
    title: "1.0.14",
    description:
      "Wandr app launch: the app is available on iOS and Android. Discover guides, explore places and stops, and navigate with turn-by-turn directions—online or offline.",
  },
];

/** Returns entries to show on the web changelog (default: all entries except `showOnWeb: false`). */
export function getReleaseNotesForWeb(): ReleaseNoteEntry[] {
  return RELEASE_NOTE_ENTRIES.filter((e) => e.showOnWeb !== false);
}
