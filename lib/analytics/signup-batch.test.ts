import { describe, expect, it } from "vitest";

import { normalizeLeadEmail, readBatch } from "./signup-batch";

describe("normalizeLeadEmail", () => {
  it("trims and lowercases, matching how adoption matches", () => {
    expect(normalizeLeadEmail("  James@Example.COM ")).toBe(
      "james@example.com",
    );
  });

  it("KEEPS a +tag, because findAdoptableCases keeps it too", () => {
    // Stripping it would count an account the product would never bind to the
    // lead — a conversion the customer never actually got.
    expect(normalizeLeadEmail("james+cis@example.com")).toBe(
      "james+cis@example.com",
    );
  });
});

describe("readBatch — the pre-committed rule", () => {
  it("refuses to read an empty denominator as 0%", () => {
    // The imported-cohort error, in its other form: no leads captured means the
    // batch has not run, not that the gate failed.
    const reading = readBatch(0, 0);
    expect(reading.verdict).toBe("no_leads_yet");
    expect(reading.shipsNext).toMatch(/Wait for leads/);
  });

  it("sends zero conversions to the FRONT DOOR row, not the leak row", () => {
    const reading = readBatch(0, 10);
    expect(reading.verdict).toBe("front_door");
    expect(reading.shipsNext).toMatch(/Fix delivery/);
    // The distinction that matters: it must not propose a gate change.
    expect(reading.reading).toMatch(/NOT read this as a gate-position result/);
  });

  it("keeps position 3 at or above 60%", () => {
    expect(readBatch(6, 10).verdict).toBe("not_the_constraint");
    expect(readBatch(10, 10).verdict).toBe("not_the_constraint");
  });

  it("treats just under 60% as leaking but usable", () => {
    expect(readBatch(59, 100).verdict).toBe("leaking_but_usable");
  });

  it("puts EXACTLY 30% in the middle row — the bottom band is strict", () => {
    expect(readBatch(3, 10).verdict).toBe("leaking_but_usable");
    expect(readBatch(29, 100).verdict).toBe("account_step_is_the_leak");
  });

  it("names the account step as the leak below 30%", () => {
    const reading = readBatch(1, 10);
    expect(reading.verdict).toBe("account_step_is_the_leak");
    // Both directions must survive into the output — the rule deliberately
    // refuses to pick one from the number alone.
    expect(reading.shipsNext).toMatch(/gate earlier/);
    expect(reading.shipsNext).toMatch(/tokenised upload link/);
    expect(reading.shipsNext).toMatch(/reminder replies, not by the number/);
  });

  it("every verdict carries something to ship", () => {
    for (const [converted, captured] of [
      [0, 0],
      [0, 10],
      [1, 10],
      [3, 10],
      [9, 10],
    ]) {
      const reading = readBatch(converted, captured);
      expect(reading.reading.length).toBeGreaterThan(0);
      expect(reading.shipsNext.length).toBeGreaterThan(0);
    }
  });
});
