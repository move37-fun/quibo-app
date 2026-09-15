import { describe, expect, it } from "vitest";
import {
  diffSnapshots,
  formatDiff,
  hasChanges,
  normalizeEntries,
  OBJECTION_WINDOW_DAYS,
  objectionDeadline,
  type SubprocessorEntry,
  type SubprocessorSnapshot,
} from "./subprocessor-snapshot";

/** Build a snapshot around a set of entries; the envelope fields never affect a diff. */
function snapshot(entries: SubprocessorEntry[]): SubprocessorSnapshot {
  return {
    source: "https://trust.anthropic.com/subprocessors",
    capturedAt: "2026-08-26T00:00:00.000Z",
    pageVersion: null,
    entries: normalizeEntries(entries),
  };
}

const entry = (
  name: string,
  purpose = "Cloud Infrastructure",
  location = "Worldwide",
  products = "All Products",
): SubprocessorEntry => ({ name, purpose, location, products });

describe("normalizeEntries", () => {
  it("collapses the whitespace the page renders between nodes", () => {
    const [only] = normalizeEntries([
      entry(
        "  Amazon\n  Web   Services ",
        " Cloud\tInfrastructure ",
        " Worldwide\n",
      ),
    ]);

    expect(only).toEqual({
      name: "Amazon Web Services",
      purpose: "Cloud Infrastructure",
      location: "Worldwide",
      products: "All Products",
    });
  });

  it("sorts by name so the snapshot has one canonical form", () => {
    const names = normalizeEntries([
      entry("Stripe"),
      entry("Amazon Web Services"),
      entry("Cloudflare"),
    ]).map((item) => item.name);

    expect(names).toEqual(["Amazon Web Services", "Cloudflare", "Stripe"]);
  });

  it("drops nameless rows, which are layout artefacts rather than sub-processors", () => {
    expect(normalizeEntries([entry("   "), entry("Stripe")])).toHaveLength(1);
  });
});

describe("diffSnapshots", () => {
  it("reports nothing when the same list comes back in a different order", () => {
    // The Trust Center paginates and reorders its own list. If a reshuffle read as
    // a wholesale add-and-remove the check would cry wolf and get ignored — which
    // is the exact failure this control exists to avoid.
    const before = snapshot([
      entry("Stripe"),
      entry("Cloudflare"),
      entry("WorkOS"),
    ]);
    const after = snapshot([
      entry("WorkOS"),
      entry("Stripe"),
      entry("Cloudflare"),
    ]);

    const diff = diffSnapshots(before, after);

    expect(hasChanges(diff)).toBe(false);
    expect(formatDiff(diff)).toBe("No change against the committed baseline.");
  });

  it("detects a newly appointed sub-processor — the event the 15-day clock hangs on", () => {
    const before = snapshot([entry("Stripe")]);
    const after = snapshot([
      entry("Stripe"),
      entry("Nutun", "User support", "South Africa"),
    ]);

    const diff = diffSnapshots(before, after);

    expect(diff.added.map((item) => item.name)).toEqual(["Nutun"]);
    expect(diff.removed).toEqual([]);
    expect(diff.changed).toEqual([]);
    expect(hasChanges(diff)).toBe(true);
  });

  it("detects a removal", () => {
    const diff = diffSnapshots(
      snapshot([entry("Stripe"), entry("WorkOS")]),
      snapshot([entry("Stripe")]),
    );

    expect(diff.removed.map((item) => item.name)).toEqual(["WorkOS"]);
    expect(diff.added).toEqual([]);
  });

  it("reports a moved sub-processor as CHANGED, never as a remove plus an add", () => {
    // An existing recipient quietly moving country is the most consequential change
    // this can see, and matching by name is what keeps it visible as one event.
    const diff = diffSnapshots(
      snapshot([entry("Intercom", "User support", "United States")]),
      snapshot([entry("Intercom", "User support", "Ireland")]),
    );

    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.changed).toEqual([
      {
        name: "Intercom",
        field: "location",
        before: "United States",
        after: "Ireland",
      },
    ]);
  });

  it("reports every changed field on one entry", () => {
    const diff = diffSnapshots(
      snapshot([entry("Boldr", "User support", "Philippines", "All Products")]),
      snapshot([
        entry("Boldr", "Customer support", "Philippines", "Claude for Work"),
      ]),
    );

    expect(diff.changed.map((change) => change.field).sort()).toEqual([
      "products",
      "purpose",
    ]);
  });

  it("matches names case-insensitively, so a capitalisation edit is not a re-appointment", () => {
    const diff = diffSnapshots(
      snapshot([entry("Google Cloud Platform")]),
      snapshot([entry("Google cloud platform")]),
    );

    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
  });
});

describe("objectionDeadline", () => {
  it("adds the DPA's 15-day window", () => {
    expect(
      objectionDeadline(new Date("2026-08-26T00:00:00Z")).toISOString(),
    ).toBe("2026-09-10T00:00:00.000Z");
    expect(OBJECTION_WINDOW_DAYS).toBe(15);
  });

  it("crosses a month and a year boundary correctly", () => {
    expect(
      objectionDeadline(new Date("2026-12-24T00:00:00Z")).toISOString(),
    ).toBe("2027-01-08T00:00:00.000Z");
  });

  it("does not mutate the date it is given", () => {
    const published = new Date("2026-08-26T00:00:00Z");
    objectionDeadline(published);
    expect(published.toISOString()).toBe("2026-08-26T00:00:00.000Z");
  });
});

describe("formatDiff", () => {
  it("labels each kind of change so the CI issue body reads without the code", () => {
    const report = formatDiff(
      diffSnapshots(
        snapshot([
          entry("Stripe"),
          entry("WorkOS"),
          entry("Intercom", "User support", "United States"),
        ]),
        snapshot([
          entry("Stripe"),
          entry("Intercom", "User support", "Ireland"),
          entry("Nutun"),
        ]),
      ),
    );

    expect(report).toContain("ADDED    Nutun");
    expect(report).toContain("REMOVED");
    expect(report).toContain(
      'CHANGED  Intercom | location: "United States" → "Ireland"',
    );
  });
});
