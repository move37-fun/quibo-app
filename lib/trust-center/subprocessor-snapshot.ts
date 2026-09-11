/**
 * ============================================================================
 *  ANTHROPIC SUB-PROCESSOR WATCH — the pure half
 * ============================================================================
 *
 *  Anthropic's DPA (§C.1/§C.3) runs a GENERAL AUTHORISATION model: Anthropic may
 *  appoint a new sub-processor without asking first, and Quibo has a **15-day**
 *  written objection window from the date the change is published. An objection
 *  right nobody is watching for is theoretical, so this module exists to make the
 *  watching mechanical.
 *
 *  ⚠️ WHY A DIFF AND NOT A READ. Until this shipped there was NO BASELINE — nothing
 *  in the repo recorded what the list said on the day Anthropic became an `active`
 *  sub-processor. A check with nothing to compare against cannot detect a *change*,
 *  which is the only thing the objection right depends on; it can only read a list
 *  and feel productive. The committed snapshot is therefore the actual control, and
 *  git history is the dated evidence trail — a diff with a commit date behind it is
 *  better evidence than a PDF, because it says what moved and when.
 *
 *  ⚠️ THE SUBSCRIPTION IS NOT A REPLACEMENT FOR THIS, despite what it looks like.
 *  trust.anthropic.com DOES offer "Subscribe to updates" (the older claim in
 *  docs/anthropic-dpa.md that no such mechanism exists was wrong, and predated the
 *  list's move into Anthropic's Vanta-hosted Trust Center). But its Updates feed
 *  publishes compliance and accessibility notices, and NONE of the entries observed
 *  on 26 Aug 2026 concerned a sub-processor change. So a subscription may simply
 *  never fire on the one event we care about. It is a complement of unproven
 *  coverage; this diff stays load-bearing.
 *
 *  This module is PURE — no browser, no network, no clock, no filesystem. Everything
 *  that touches the outside world lives in scripts/snapshot-anthropic-subprocessors.mts,
 *  so the comparison logic (the part that decides whether a legal clock has started)
 *  is unit-testable without rendering anything.
 */

/** The canonical location of the list. `anthropic.com/subprocessors` 307-redirects here. */
export const SUBPROCESSOR_LIST_URL =
  "https://trust.anthropic.com/subprocessors";

/**
 * The written objection window in DPA §C.1/§C.3, in days, counted from publication.
 *
 * Exported as a constant rather than inlined so the deadline arithmetic and the
 * human-facing text cannot drift apart — a report saying "15 days" while computing
 * 30 would be worse than no report.
 */
export const OBJECTION_WINDOW_DAYS = 15;

/**
 * The floor below which a render is treated as FAILED rather than as a list that
 * shrank. The page is JavaScript-rendered, so a slow or partly-hydrated load yields
 * a short list rather than an error — and a short list written as a baseline would
 * silently "detect" every real sub-processor as removed on the next run, destroying
 * the evidence record in the one direction nobody would question.
 *
 * Anthropic listed well over a dozen on 26 Aug 2026, so 5 is far below any plausible
 * genuine list while still catching an empty or half-rendered page. If Anthropic ever
 * genuinely publishes fewer than this, the check REFUSES and a human looks — which is
 * the right way round to be wrong.
 */
export const MIN_PLAUSIBLE_ENTRIES = 5;

/** One row of Anthropic's published sub-processor list. */
export type SubprocessorEntry = {
  /** The sub-processor's name, e.g. "Amazon Web Services". */
  name: string;
  /** What Anthropic says it does, e.g. "Cloud Infrastructure". */
  purpose: string;
  /** Where Anthropic says it processes, e.g. "Worldwide" or "United States". */
  location: string;
  /** Which Anthropic products it covers. Empty string when the page shows none. */
  products: string;
};

/** A dated capture of the whole list — the unit that gets committed and diffed. */
export type SubprocessorSnapshot = {
  /** The URL actually read, recorded so a snapshot proves its own provenance. */
  source: string;
  /** ISO-8601 instant of capture. Supplied by the caller; this module has no clock. */
  capturedAt: string;
  /**
   * Vanta's build id from the page's `data-version` attribute, where present.
   * Not load-bearing — it moves on Vanta deploys that change nothing about the
   * list — but it is the one handle on "was this the same page shape as last time"
   * when an extraction bug is suspected.
   */
  pageVersion: string | null;
  /** Normalised, name-sorted entries. */
  entries: SubprocessorEntry[];
};

/** A single field-level change to an entry that exists in both snapshots. */
export type SubprocessorFieldChange = {
  name: string;
  field: keyof SubprocessorEntry;
  before: string;
  after: string;
};

export type SubprocessorDiff = {
  added: SubprocessorEntry[];
  removed: SubprocessorEntry[];
  changed: SubprocessorFieldChange[];
};

/** Collapse runs of whitespace and trim — the page renders entries across several nodes. */
function tidy(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Tidy every field and sort by name, so the snapshot has ONE canonical form.
 *
 * Sorting matters more than it looks: the Trust Center paginates and reorders its
 * own list, so without a stable order a cosmetic reshuffle would render as a wholesale
 * add-and-remove. A check that cries wolf gets ignored, which is the failure mode this
 * whole control exists to avoid.
 */
export function normaliseEntries(
  entries: readonly SubprocessorEntry[],
): SubprocessorEntry[] {
  return entries
    .map((entry) => ({
      name: tidy(entry.name),
      purpose: tidy(entry.purpose),
      location: tidy(entry.location),
      products: tidy(entry.products),
    }))
    .filter((entry) => entry.name.length > 0)
    .sort((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
    );
}

/**
 * Compare a freshly rendered list against the committed baseline.
 *
 * Matching is by NAME (case-insensitively): the name is the only field that
 * identifies a legal person, and treating a purpose or location edit as a
 * remove-plus-add would hide the thing most worth noticing — an existing
 * sub-processor quietly moving to a new country.
 */
export function diffSnapshots(
  baseline: SubprocessorSnapshot,
  current: SubprocessorSnapshot,
): SubprocessorDiff {
  const key = (name: string) => name.toLowerCase();
  const before = new Map(
    baseline.entries.map((entry) => [key(entry.name), entry]),
  );
  const after = new Map(
    current.entries.map((entry) => [key(entry.name), entry]),
  );

  const added = current.entries.filter((entry) => !before.has(key(entry.name)));
  const removed = baseline.entries.filter(
    (entry) => !after.has(key(entry.name)),
  );

  const changed: SubprocessorFieldChange[] = [];
  for (const entry of current.entries) {
    const previous = before.get(key(entry.name));
    if (!previous) continue;
    for (const field of ["purpose", "location", "products"] as const) {
      if (previous[field] !== entry[field]) {
        changed.push({
          name: entry.name,
          field,
          before: previous[field],
          after: entry[field],
        });
      }
    }
  }

  return { added, removed, changed };
}

/** Whether anything at all moved. The check's exit code hangs off this. */
export function hasChanges(diff: SubprocessorDiff): boolean {
  return (
    diff.added.length > 0 || diff.removed.length > 0 || diff.changed.length > 0
  );
}

/**
 * The date by which a written objection must be sent, counted from publication.
 *
 * Takes the reference date as an argument because this module has no clock — and
 * because the clock the DPA specifies starts when Anthropic PUBLISHES the change,
 * which may predate our detecting it. Passing the detection date is the conservative
 * substitute when no published date is available, never the correct one: it can only
 * ever overstate how long is left.
 */
export function objectionDeadline(publishedAt: Date): Date {
  const deadline = new Date(publishedAt.getTime());
  deadline.setUTCDate(deadline.getUTCDate() + OBJECTION_WINDOW_DAYS);
  return deadline;
}

/** Render a diff as plain lines, for a terminal and for the CI issue body. */
export function formatDiff(diff: SubprocessorDiff): string {
  if (!hasChanges(diff)) return "No change against the committed baseline.";

  // " | " separates the fields rather than prose punctuation: `location` now
  // carries its own colon ("Ireland: AWS eu-west-1"), so a colon here would
  // read as part of the value in the CI issue body.
  const lines: string[] = [];
  for (const entry of diff.added) {
    lines.push(
      `ADDED    ${entry.name} | ${entry.purpose} | ${entry.location}` +
        (entry.products ? ` (${entry.products})` : ""),
    );
  }
  for (const entry of diff.removed) {
    lines.push(`REMOVED  ${entry.name} | ${entry.purpose} | ${entry.location}`);
  }
  for (const change of diff.changed) {
    lines.push(
      `CHANGED  ${change.name} | ${change.field}: "${change.before}" → "${change.after}"`,
    );
  }
  return lines.join("\n");
}
