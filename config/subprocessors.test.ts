import { describe, expect, it } from "vitest";
import {
  ANTHROPIC_NAME,
  requiresTransferSafeguard,
  SUBPROCESSORS,
  type Subprocessor,
  subprocessorsByStatus,
} from "./subprocessors";

describe("SUBPROCESSORS", () => {
  it("is non-empty and has at least one active entry", () => {
    // Guards against every assertion below passing vacuously on an empty list —
    // the same trap the RECONCILIATION_LEAK_MARKERS non-empty test exists for.
    expect(SUBPROCESSORS.length).toBeGreaterThan(0);
    expect(subprocessorsByStatus("active").length).toBeGreaterThan(0);
  });

  it("gives every entry a name, purpose and location", () => {
    // These three are what a data subject reads. An empty one renders a blank
    // bullet on a published legal page rather than failing anything.
    const incomplete = SUBPROCESSORS.filter(
      (entry) =>
        !entry.name.trim() || !entry.purpose.trim() || !entry.location.trim(),
    ).map((entry) => entry.name || "(unnamed)");

    expect(incomplete).toEqual([]);
  });

  it("names a transfer mechanism for exactly the third-country entries", () => {
    // UK GDPR Art. 44: a third-country transfer needs a safeguard, and naming
    // one for a UK/adequate recipient overstates what is happening. Both
    // directions are wrong, so this is an equivalence, not a one-way check.
    const wrong = SUBPROCESSORS.filter(
      (entry) =>
        (entry.jurisdiction === "third-country") !==
        (entry.transferMechanism !== null),
    ).map((entry) => entry.name);

    expect(wrong).toEqual([]);
  });

  it("agrees with requiresTransferSafeguard", () => {
    for (const entry of SUBPROCESSORS) {
      expect(requiresTransferSafeguard(entry)).toBe(
        entry.jurisdiction === "third-country",
      );
    }
  });

  it("lists Anthropic exactly once, under the exported name", () => {
    // Task 3's gate matches the tree against ANTHROPIC_NAME. A rename here that
    // did not update the entry would silently disarm that gate.
    const matches = SUBPROCESSORS.filter(
      (entry) => entry.name === ANTHROPIC_NAME,
    );

    expect(matches).toHaveLength(1);
  });

  it("has no duplicate names", () => {
    const names = SUBPROCESSORS.map((entry) => entry.name);

    expect(names).toEqual([...new Set(names)]);
  });

  it("partitions cleanly by status", () => {
    const active = subprocessorsByStatus("active");
    const planned = subprocessorsByStatus("planned");

    expect(active.length + planned.length).toBe(SUBPROCESSORS.length);
    expect(active.every((e: Subprocessor) => e.status === "active")).toBe(true);
  });

  it("records a confirmation state for every entry", () => {
    const missing = SUBPROCESSORS.filter(
      (entry) => typeof entry.confirmed !== "boolean",
    ).map((entry) => entry.name);

    expect(missing).toEqual([]);
  });
});
