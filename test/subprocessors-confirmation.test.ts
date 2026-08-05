import { describe, expect, it } from "vitest";
import { SUBPROCESSORS } from "../config/subprocessors";

/**
 * ============================================================================
 *  THE CONFIRM GATE — NO UNVERIFIED VENDOR FACT REACHES THE PRIVACY POLICY
 * ============================================================================
 *
 *  WHY THIS EXISTS: config/subprocessors.ts carries a `confirmed: boolean` on
 *  every entry (see that file's own header for the full rationale). `confirmed`
 *  is separate from `status` — an entry can be entirely honest about being
 *  `planned` and still assert an unverified identity fact, because
 *  app/privacy/page.tsx names a legal entity and a processing country for
 *  planned vendors too. So this gate does NOT filter by status the way
 *  test/subprocessors-gate.test.ts does.
 *
 *  This test was written deliberately RED, as the mechanism that kept an
 *  unverified claim from merging. All four entries it originally named have
 *  since been resolved against a live source, and it now passes:
 *
 *    - Supabase, Inc.            — live project region read off the dashboard
 *                                  (eu-west-1). Still `third-country`: the
 *                                  region says where data sits, not that a
 *                                  US-incorporated provider lacks access.
 *    - Anthropic Ireland, Limited — the Commercial Terms make the counterparty
 *                                  depend on the customer's residence, and a
 *                                  UK customer gets the Irish entity. The plan
 *                                  had assumed "Anthropic PBC" and was wrong.
 *    - Plaid Financial Ltd       — SCCs, per its privacy policy, with
 *                                  processing in US AWS regions. Its
 *                                  "adequacy decisions" wording made this look
 *                                  settled early: no general UK adequacy
 *                                  decision covers the US.
 *    - Stripe Payments UK Limited — UK IDTA, per its privacy policy, also
 *                                  processing in US AWS regions.
 *
 *  Its job now is forward-looking: any vendor ADDED to that list, or any entry
 *  whose facts are reopened, lands here as a failure until someone verifies it.
 *  That is the point — the expensive lesson behind this file was that flipping
 *  `confirmed` on four entries would have turned CI green while publishing
 *  "processed in United Kingdom", no safeguard named, for two US processors.
 *  Internal consistency is not accuracy, and the equivalence check in
 *  config/subprocessors.test.ts cannot tell the difference.
 *
 *  IF THIS TEST IS FAILING: at least one entry has `confirmed: false`. Read the
 *  real value from the source named in the failure message, correct that
 *  entry's `name`/`location`/`jurisdiction` if what you find differs from what
 *  is written, and only then flip `confirmed` to `true`. The fix is never to
 *  delete this test, weaken the assertion, or flip the flag without having
 *  checked — and note that an access-control or security commitment is an
 *  Art. 32 measure, not an Art. 44 transfer safeguard, so it cannot settle
 *  `transferMechanism` no matter how reassuring it reads.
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
  // Keyed to the resolved Irish entity, not "Anthropic PBC" — a stale key here
  // would silently fall through to the generic message if this entry ever went
  // back to unconfirmed.
  "Anthropic Ireland, Limited":
    "the Anthropic Console (Settings → Organization) — the Commercial Terms make the " +
    "counterparty depend on where the customer resides, so this only needs re-checking " +
    "if the account was created under a non-UK address",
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
