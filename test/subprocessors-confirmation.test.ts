import { describe, expect, it } from "vitest";
import { SUBPROCESSORS } from "../config/subprocessors";

/**
 * ============================================================================
 *  THE CONFIRM GATE — DELIBERATELY RED UNTIL THE FACTS ARE VERIFIED
 * ============================================================================
 *
 *  THIS TEST IS SUPPOSED TO FAIL RIGHT NOW. That is not a mistake, and the
 *  correct response to seeing it red in CI is NOT to delete it, skip it, or
 *  soften its assertion — see "if this test is failing" at the bottom.
 *
 *  WHY THIS EXISTS: config/subprocessors.ts carries a `confirmed: boolean` on
 *  every entry (see that file's own header comment for the full rationale).
 *  `confirmed` is separate from `status` — an entry can be entirely honest
 *  about being `planned` and still assert an unverified identity fact. Three
 *  entries are `confirmed: false` as of this writing:
 *
 *    - Supabase, Inc.    — the LIVE project's region is unread off the
 *                          Supabase dashboard; app/privacy/page.tsx renders
 *                          `location` as a present-tense processing country,
 *                          so a wrong guess here is a false statement to
 *                          every data subject who reads the page.
 *    - Anthropic PBC     — which Anthropic entity executed the Commercial
 *                          Terms is unverified, and that fact decides whether
 *                          the UK IDTA or the bare EU SCCs is the operative
 *                          transfer route (docs/anthropic-dpa.md's CONFIRM
 *                          list).
 *    - Stripe Payments UK, Ltd. — the contracting entity for a UK business is
 *                          unverified; the name is a tentative draft, not a
 *                          confirmed fact.
 *
 *  All three publish a string to data subjects regardless of `status`
 *  (Supabase is `active`; Anthropic and Stripe are `planned` but still name
 *  a legal entity on the page), which is why this gate does not filter by
 *  status the way test/subprocessors-gate.test.ts does.
 *
 *  A doc note asking someone to check would not stop a merge. This failing
 *  assertion is the mechanism that does: it is meant to keep this PR (and any
 *  later one, until the facts land) out of a clean `npm test` run.
 *
 *  IF THIS TEST IS FAILING: that means at least one entry in
 *  config/subprocessors.ts still has `confirmed: false`. The fix is to read
 *  the real value from the source named in the failure message below, update
 *  the entry's `name`/`location`/`jurisdiction` if what you find differs from
 *  what is currently written, and only then flip `confirmed` to `true`. The
 *  fix is never to delete this test, weaken this assertion, or set
 *  `confirmed: true` without having actually checked the source — doing so
 *  would let an unverified claim (e.g. the wrong country, the wrong legal
 *  entity) reach the published privacy policy, which is the exact failure
 *  this file exists to block.
 */

/**
 * Where to go read the fact that each entry's `confirmed: false` stands in
 * for. Keyed by name (rather than hard-coding the failure text) so the
 * message is built FROM `SUBPROCESSORS` and cannot go stale as entries are
 * added, renamed, or resolved — an unconfirmed entry with no mapping here
 * still gets a (generic) message rather than silently vanishing from the
 * output, which is the failure mode a hard-coded string list would have.
 */
const WHERE_TO_VERIFY: Record<string, string> = {
  "Supabase, Inc.":
    "the Supabase dashboard for the LIVE project (Project Settings → General → Region)",
  "Anthropic PBC":
    "the Anthropic Console (Settings → Organization, or the accepted Commercial " +
    "Terms' signature block) — see docs/anthropic-dpa.md's CONFIRM list for what " +
    "the contracting entity decides",
  // US processing is now established from Plaid's own privacy policy, so the
  // open question is no longer WHERE the data goes but WHICH Art. 44 instrument
  // carries it. "Adequacy" is not available: the UK has no general US adequacy
  // decision, only the data bridge for the UK Extension to the EU-US DPF, and
  // only for certified organisations.
  "Plaid Financial Ltd":
    "Plaid's DPA (which Art. 44 instrument they rely on for UK transfers — the " +
    "UK IDTA/SCCs, or a DPF certification that covers the UK Extension). Note " +
    "their access-control commitments are Art. 32 measures and cannot answer this",
  "Stripe Payments UK Limited":
    "the Stripe Dashboard (Business settings → the UK contracting entity on the account)",
};

describe("sub-processor CONFIRM gate", () => {
  it("has entries to check", () => {
    // Without this, "every entry is confirmed" below passes vacuously on an
    // empty list — the exact shape test/subprocessors-gate.test.ts and
    // test/migrations.test.ts both guard against for their own arrays.
    expect(SUBPROCESSORS.length).toBeGreaterThan(0);
  });

  it("has every sub-processor's identity facts verified against a live source", () => {
    const unconfirmed = SUBPROCESSORS.filter((entry) => !entry.confirmed);

    if (unconfirmed.length === 0) {
      // All facts verified — this is the intended, eventual green state.
      return;
    }

    const bullets = unconfirmed.map((entry) => {
      const where =
        WHERE_TO_VERIFY[entry.name] ??
        "a live source for this vendor (no WHERE_TO_VERIFY entry recorded for it — add one)";
      return `  - ${entry.name}: read the fact from ${where}, then set confirmed: true`;
    });

    // A plain throw (rather than expect().toEqual()) so the whole
    // explanation — not just a list diff — is what a future engineer sees in
    // the terminal and in CI output.
    throw new Error(
      [
        `${unconfirmed.length} sub-processor(s) in config/subprocessors.ts publish an ` +
          "UNVERIFIED identity fact to data subjects on app/privacy/page.tsx:",
        ...bullets,
        "",
        "This is a deliberate gate, not a bug: verify the value against the source " +
          "above and flip `confirmed` to true. Do NOT delete this test, weaken this " +
          "assertion, or flip `confirmed` without having actually checked the source " +
          "— see this file's header comment for why.",
      ].join("\n"),
    );
  });
});
