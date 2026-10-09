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

  it("records what was checked for every confirmed entry", () => {
    // `confirmed: true` is a claim that someone verified this vendor's identity
    // and location against a live source. Without a note saying WHAT they
    // checked, the flag is unauditable: a later reader cannot re-verify it, and
    // cannot spot the easy error of accepting an Art. 32 security measure
    // ("access is restricted to staff with a business need") as though it were
    // an Art. 44 transfer safeguard. The flag alone is cheap to flip; the
    // evidence string is what makes flipping it deliberate.
    const unevidenced = SUBPROCESSORS.filter(
      (entry) => entry.confirmed && !entry.verifiedAgainst?.trim(),
    ).map((entry) => entry.name);

    expect(unevidenced).toEqual([]);
  });

  it("names a transfer mechanism for every third-country entry, confirmed or not", () => {
    // Separate from the equivalence test above, and pointed the other way: that
    // one keeps the two FIELDS consistent with each other, which stays true
    // even when both are factually wrong (a US vendor recorded as `uk` with no
    // safeguard is self-consistent). This one is the floor that must hold while
    // a location is still being corrected — an entry moved to `third-country`
    // must never sit with a null safeguard, even mid-investigation.
    const unsafeguarded = SUBPROCESSORS.filter(
      (entry) =>
        entry.jurisdiction === "third-country" &&
        !entry.transferMechanism?.trim(),
    ).map((entry) => entry.name);

    expect(unsafeguarded).toEqual([]);
  });
});

describe("n8n sub-processor", () => {
  it("is declared active, because lead PII transits n8n Cloud", () => {
    // The Facebook lead-ads automation (docs/superpowers/specs/2026-08-28-
    // facebook-lead-form-automation-design.md) routes every lead's name,
    // phone number and email address through n8n Cloud before they reach
    // POST /api/leads/from-lead-form. That makes n8n a live recipient from
    // the moment any real lead flows through it, so the disclosure has to
    // land ahead of the automation going live — same discipline as Stripe.
    const n8n = SUBPROCESSORS.find((entry) =>
      entry.name.toLowerCase().includes("n8n"),
    );

    expect(n8n).toBeDefined();
    expect(n8n?.status).toBe("active");
  });
});

describe("Mailgun sub-processor", () => {
  it("is active while Supabase Auth sends real sign-in mail through Mailgun", () => {
    const mailgun = SUBPROCESSORS.find(
      (entry) => entry.name === "Mailgun Technologies, Inc.",
    );

    expect(mailgun?.status).toBe("active");
  });
});

it("discloses_self_hosted_pdf_rendering_under_the_existing_cloudflare_processor", () => {
  const cloudflare = SUBPROCESSORS.filter(
    (entry) => entry.name === "Cloudflare, Inc.",
  );
  expect(cloudflare).toHaveLength(1);
  expect(cloudflare[0]).toMatchObject({
    status: "active",
    jurisdiction: "third-country",
  });
  expect(cloudflare[0].purpose).toMatch(/PDF rendering/i);
  expect(
    SUBPROCESSORS.some((entry) => /gotenberg|render\.com/i.test(entry.name)),
  ).toBe(false);
});
