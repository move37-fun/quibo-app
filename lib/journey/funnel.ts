/**
 * The journey drop-off, shaped for rendering. PURE: gathering is elsewhere.
 *
 * TWO BANDS, SCALED DIFFERENTLY ON PURPOSE.
 *
 * Before capture, identity is impossible (the analytics session exists only
 * under consent, and almost nobody grants it) and also unnecessary, so the band
 * is aggregate event counts with an N in the hundreds. It earns a percentage.
 *
 * ⚠️ AND THAT PERCENTAGE IS DIRECTIONAL ONLY. The denominator is contaminated by
 * crawler traffic that cannot be separated from human after the fact: page_view
 * carries no user agent. The card says so; do not quietly drop the caveat.
 *
 * After capture, identity is certain and the counts are of LEADS, currently one
 * or two. That band carries counts and NO percentage, deliberately: a rate over
 * N=2 is noise, and it is the kind of number that survives into a meeting long
 * after its denominator is forgotten.
 */
import {
  JOURNEY_STATION_COPY,
  type JourneyStation,
  VISIBLE_JOURNEY_STATIONS,
} from "@/lib/journey/stations";

/** Raw pre-capture counts. `null` = the read failed (never 0-as-unknown). */
export interface PreCaptureCounts {
  pageViews: number | null;
  calculations: number | null;
  captures: number | null;
  /** Side exits, reported beside the band rather than inside it. */
  vatGate: number | null;
  regionGate: number | null;
}

/**
 * Per-station lead counts, both halves of the metric.
 *
 * `null` = the underlying table was unavailable. NEVER 0-as-unknown: rendering a
 * failed read as zero says nobody reached the step, which is the opposite of
 * "we could not tell". Same rule as lib/admin/funnel.ts.
 */
export interface StationCounts {
  reached: Record<JourneyStation, number | null>;
  completed: Record<JourneyStation, number | null>;
}

export interface PreCaptureRow {
  label: string;
  count: number | null;
  /** Percentage of the previous row, 1dp. `null` for the first and wherever there is no basis. */
  conversion: number | null;
  /**
   * Bar width 0-100, relative to the largest pre-capture stage. 0 when unknown.
   * Mirrors `FunnelStage.widthPct` in lib/admin/funnel.ts: scaled against the
   * largest stage rather than the first, so a rendering never overflows its track.
   * Station rows carry no equivalent field — see buildStationBand.
   */
  widthPct: number;
}

export interface StationRow {
  station: JourneyStation;
  label: string;
  /** `null` = unreadable, not zero. The card renders it as an en dash. */
  reached: number | null;
  completed: number | null;
}

const PRE_CAPTURE_STAGES: { key: keyof PreCaptureCounts; label: string }[] = [
  { key: "pageViews", label: "Landing page views" },
  { key: "calculations", label: "Estimates shown" },
  { key: "captures", label: "Leads captured" },
];

/** Round to 1 decimal place (80 stays 80; 1.311… becomes 1.3). */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Shape the anonymous, pre-capture half. */
export function buildPreCaptureBand(counts: PreCaptureCounts): PreCaptureRow[] {
  // Scale against the biggest stage rather than the first, same as buildFunnel in
  // lib/admin/funnel.ts and for the same reason: a bar never overflows its track.
  const known = PRE_CAPTURE_STAGES.map((s) => counts[s.key]).filter(
    (n): n is number => n !== null,
  );
  const max = known.length ? Math.max(...known) : 0;

  return PRE_CAPTURE_STAGES.map((stage, i) => {
    const count = counts[stage.key];
    const prev = i === 0 ? null : counts[PRE_CAPTURE_STAGES[i - 1].key];
    return {
      label: stage.label,
      count,
      // Needs both sides known and a non-zero denominator to mean anything.
      conversion:
        count === null || prev === null || prev === 0
          ? null
          : round1((count / prev) * 100),
      widthPct: count === null || max <= 0 ? 0 : round1((count / max) * 100),
    };
  });
}

/** Shape the per-lead half. Counts only: see the header. */
export function buildStationBand(counts: StationCounts): StationRow[] {
  return VISIBLE_JOURNEY_STATIONS.map((station) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    reached: counts.reached[station],
    completed: counts.completed[station],
  }));
}
