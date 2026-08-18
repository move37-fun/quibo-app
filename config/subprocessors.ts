/**
 * ============================================================================
 *  SUB-PROCESSORS — THE NAMED DISCLOSURE BEHIND app/privacy/page.tsx
 * ============================================================================
 *
 *  UK GDPR Art. 13(1)(e)/(f): a data subject is entitled to know the recipients
 *  of their personal data and whether it leaves the UK. app/privacy/page.tsx
 *  RENDERS FROM THIS LIST rather than hard-coding a second copy in JSX, so the
 *  page a customer reads and the CI gate in test/subprocessors-gate.test.ts
 *  cannot disagree about who processes what.
 *
 *  ----------------------------------------------------------------------------
 *  WHY `status` EXISTS — the trap this file is shaped around:
 *
 *  Most of this stack is BUILT BUT DARK — and "dark" is not the same as "flag
 *  off". BILLING_ENABLED is now `true` (13 Aug 2026) while Stripe still receives
 *  nothing, because every lead resolves to the free cohort so no mandate form
 *  ever renders (`payments` is 0 rows on quibo-live, re-verified 18 Aug 2026).
 *  That is now the ONLY reason: the customer dashboard being unreachable used to
 *  be given as a second one and is no longer true. BANK_FEED_ENABLED still
 *  defaults false. So
 *  read the STATUS field, never a config flag, to know who actually receives
 *  data. The previous role-based list named "our payment processor"
 *  and "our FCA-regulated Open Banking provider" as CURRENT recipients anyway —
 *  a privacy policy overstating who receives customer data.
 *
 *  Naming Anthropic as a current recipient would repeat that in the alarming
 *  direction: it would tell a subcontractor their bank statements go to a US AI
 *  vendor when nothing sends them anywhere. Wrong in the reassuring direction is
 *  a compliance gap; wrong in the alarming direction is still a false statement,
 *  and it costs the page the credibility that makes it worth reading.
 *
 *  So `planned` means: contracted, or built, but processing NO customer data
 *  yet. Flipping an entry to `active` is a deliberate act — and for Anthropic it
 *  is now ENFORCED: test/subprocessors-gate.test.ts fails if a transport enters
 *  the tree while the entry still says `planned`.
 *  ----------------------------------------------------------------------------
 *
 *  WHY `confirmed` EXISTS — a second, narrower trap:
 *
 *  `status` says whether a recipient is live; `confirmed` says whether the
 *  IDENTITY facts about it (name, location, jurisdiction) were read off a real
 *  source rather than inferred or assumed. An entry can be entirely honest
 *  about being `planned` and still assert an unverified country. A later task
 *  (test/subprocessors-confirmation.test.ts) fails CI while any entry here is
 *  `confirmed: false`, which is what stops an unverified claim — e.g. the wrong
 *  Anthropic contracting entity, which decides UK IDTA vs bare EU SCCs — from
 *  reaching the published policy. The flag lives on the entry, not as a marker
 *  string inside `location`, because a marker string would render to customers.
 */

/** `planned` = contracted or built, but processing no customer data yet. */
export type SubprocessorStatus = "active" | "planned";

/**
 * Adequacy posture, which decides whether an Art. 44 safeguard is required.
 *
 * `adequate` covers recipients in a jurisdiction the UK has recognised
 * (e.g. the EEA). Note that storage inside an adequate jurisdiction does NOT by
 * itself make a vendor `adequate`: a US-incorporated parent with support access
 * to that storage is still transferring. Where that applies we record
 * `third-country` and name the safeguard — over-disclosing a safeguard is safe,
 * whereas under-disclosing one is the Art. 13(1)(f) gap this file closes.
 */
export type Jurisdiction = "uk" | "adequate" | "third-country";

export type Subprocessor = {
  /** Legal entity name, as it should appear to a data subject. */
  name: string;
  /** What it does for us, in the plain English the privacy page renders. */
  purpose: string;
  /** Where the data is processed. Prose, because "global edge network" is the honest answer for some. */
  location: string;
  jurisdiction: Jurisdiction;
  /** The Art. 44 safeguard. Non-null iff `jurisdiction === "third-country"`. */
  transferMechanism: string | null;
  status: SubprocessorStatus;
  /**
   * Companies House number (UK entities) or equivalent registration, where we
   * hold it. Not rendered to customers — it exists so the Art. 30 record names
   * a specific legal person rather than a trading name, since several of these
   * vendors have a UK subsidiary and a US parent with similar names.
   */
  registrationNumber: string | null;
  /**
   * Whether `name`, `location` and `jurisdiction` have been verified against a
   * live source (a vendor dashboard or contract) rather than inferred.
   *
   * NOT cosmetic: test/subprocessors-confirmation.test.ts FAILS while any entry
   * is `false`, which is what stops an unverified country claim reaching the
   * published privacy policy. A marker string inside `location` would have
   * rendered to customers, so the flag lives here instead.
   */
  confirmed: boolean;
  /**
   * WHAT was checked to justify `confirmed`. Required whenever `confirmed` is
   * true — config/subprocessors.test.ts enforces that, so the flag cannot be
   * flipped as a bare boolean with no audit trail behind it.
   *
   * This is the field that makes a later reader able to re-verify, or to notice
   * that the "evidence" was a security measure rather than an Art. 44 transfer
   * safeguard — a conflation that is easy to make and publishes a wrong claim.
   */
  verifiedAgainst: string | null;
};

/**
 * Exported so the CI gate matches on a constant rather than a second copy of
 * the string. A rename that missed the gate would disarm it silently.
 *
 * Anthropic **Ireland**, not PBC, because the Commercial Terms define the
 * counterparty by where the customer resides: "'Anthropic' means Anthropic
 * Ireland, Limited if Customer resides in the European Economic Area ('EEA'),
 * Switzerland or UK, and Anthropic, PBC if Customer resides anywhere else."
 * Allen Living Limited is registered in England & Wales, so it is the Irish
 * entity. PBC was the plan's assumption and it was wrong.
 */
export const ANTHROPIC_NAME = "Anthropic Ireland, Limited";

/** The standard safeguard for our US recipients: EU SCCs plus the UK addendum. */
const SCCS_PLUS_UK_ADDENDUM =
  "Standard Contractual Clauses with the UK International Data Transfer Addendum";

export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    name: "Supabase, Inc.",
    purpose: "Database and private storage for the documents you upload",
    location: "Ireland — AWS eu-west-1 (US-incorporated provider)",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    registrationNumber: null,
    confirmed: true,
    // Stays third-country DESPITE EU storage: the region only settles where the
    // data sits, and Supabase, Inc. is US-incorporated with administrative
    // access to it. See the Jurisdiction comment above.
    verifiedAgainst:
      "Live project region read from the Supabase dashboard: eu-west-1 (Ireland).",
  },
  {
    name: "Cloudflare, Inc.",
    purpose: "Website hosting and request routing",
    location: "Global edge network",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      "Global edge execution is a documented Workers product property, not an inference.",
  },
  {
    name: "Twilio Inc.",
    purpose: "Sending you SMS and WhatsApp messages",
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      "The app sends via api.twilio.com (US1 region) — recorded in CLAUDE.md.",
  },
  {
    name: ANTHROPIC_NAME,
    purpose: "Reading your bank and CIS statements to draft your claim",
    // Two legs, and the customer only cares where it ends up: the counterparty
    // is Irish, the processing is Anthropic's US infrastructure.
    location: "United States (contracting entity in Ireland)",
    jurisdiction: "third-country",
    // Deliberately NOT the SCCS_PLUS_UK_ADDENDUM constant the other entries use.
    // Contracting with the Irish entity splits the chain: our own transfer is
    // UK -> EEA, which UK adequacy for the EEA covers without an IDTA, and it is
    // the onward Ireland -> US leg that needs the SCCs. Naming the UK IDTA as
    // OUR safeguard would misdescribe which instrument does the work — which is
    // precisely what docs/anthropic-dpa.md warned the entity question decides.
    // The two-leg characterisation is worth the solicitor's eye at review.
    transferMechanism:
      "Standard Contractual Clauses covering the onward transfer to the United States",
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      'Anthropic Commercial Terms (eff. 17 Jun 2025), definition of "Anthropic": ' +
      "\"Anthropic Ireland, Limited if Customer resides in the European Economic Area ('EEA'), " +
      'Switzerland or UK, and Anthropic, PBC if Customer resides anywhere else." ' +
      "Allen Living Limited is registered in England & Wales, so the counterparty is the Irish entity. " +
      "Derived from the governing terms rather than read off the Console — if the account was ever " +
      "created under a non-UK address, re-check, because that would change the answer.",
  },
  {
    name: "Plaid Financial Ltd",
    purpose: "Connecting to your bank through FCA-regulated Open Banking",
    // Corrected from "United Kingdom": Plaid's privacy policy puts processing in
    // US AWS regions, so the FCA authorisation (FRN 804718) never meant the data
    // stays here — it proves Plaid Financial Ltd is authorised, nothing more.
    location: "United States (AWS regions)",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "planned",
    registrationNumber: "11103959",
    confirmed: true,
    // Their policy lists "adequacy decisions" first among the mechanisms it
    // relies on, which is what made this look settled earlier than it was: no
    // general UK adequacy decision covers the US, only the data bridge for the
    // UK Extension to the EU-US DPF and only for certified organisations. The
    // clause that actually carries this transfer is the SCCs it names in the
    // same sentence, offered on request — hence the mechanism above.
    verifiedAgainst:
      "Plaid privacy policy (plaid.com/legal), International Data Transfers: " +
      '"we transfer data from the EEA and UK to the United States and store data in AWS regions located in the United States", ' +
      'relying on "EU Commission- or UK Secretary of State-approved (as applicable) mechanisms ... including standard contractual clauses", ' +
      "with a copy available on request and transfer impact assessments carried out beforehand. " +
      "Same policy names Plaid Financial Ltd (London) as the responsible UK entity. Companies House 11103959.",
  },
  {
    name: "Stripe Payments UK Limited",
    purpose: "Taking the one-off fee when you file",
    // Corrected from "United Kingdom" — the UK contracting entity does not mean
    // UK-only processing.
    location: "United States (AWS regions)",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    // STILL "planned" even though BILLING_ENABLED became `true` on 13 Aug 2026,
    // and that is deliberate: the flag arms the rail, it does not make Stripe a
    // recipient. No card has reached Stripe — `payments` is 0 rows on quibo-live
    // (re-verified 18 Aug 2026) — because every lead resolves to the free cohort,
    // so `needsCard` is never true and the mandate form never renders. Naming
    // Stripe as a CURRENT recipient now would be the exact overstatement this
    // file's header warns about.
    //
    // ⚠️ ONE OF THE TWO REASONS THIS COMMENT USED TO GIVE HAS LAPSED. It said
    // CUSTOMER_DASHBOARD_ENABLED was unset in production so the mandate form
    // could not render; it is `"true"` in both wrangler environments and on
    // `main` (production in #306). The dashboard renders. Only the cohort holds.
    //
    // ⚠️ THE TRIGGER FOR "active" IS NOT THIS FLAG, AND IT IS NO LONGER A DEPLOY.
    // The old trigger — "when CUSTOMER_DASHBOARD_ENABLED is set in production and
    // a lead can resolve to PAID_COHORT… that is the same deploy that first sends
    // card data to Stripe" — is half spent and its premise is now wrong: the
    // remaining condition is the served-client counter, and
    // `cohortForServedCount` hands out PAID_COHORT BY ITSELF once 20 returns have
    // been authorised. So the first customer whose card reaches Stripe can arrive
    // with NO code change and NO deploy to hang this disclosure on, which means
    // this entry can go stale silently — the failure mode the header calls a
    // compliance gap. Flip to "active" when a lead first resolves to PAID_COHORT
    // (watch `return_authorisations` approaching 20 distinct `lead_id`), not when
    // some future deploy reminds you.
    status: "planned",
    registrationNumber: "08480771",
    confirmed: true,
    // We publish the IDTA specifically because it is valid unconditionally. The
    // evidence also cited the EU-US Data Privacy Framework, which for a UK
    // controller only helps via the UK Extension and only while the receiving
    // Stripe entity stays certified — a conditional we should not put in front
    // of a data subject as the safeguard.
    verifiedAgainst:
      "Stripe privacy policy, International Data Transfers and US Consumer Privacy Notice sections: UK IDTA relied on for UK transfers. Entity confirmed as Companies House 08480771.",
  },
];

/** Entries with the given status, in declaration order. */
export function subprocessorsByStatus(
  status: SubprocessorStatus,
): Subprocessor[] {
  return SUBPROCESSORS.filter((entry) => entry.status === status);
}

/** Whether this recipient needs an Art. 44 transfer safeguard named. */
export function requiresTransferSafeguard(entry: Subprocessor): boolean {
  return entry.jurisdiction === "third-country";
}
