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
 *  Most of this stack is BUILT BUT DARK. BILLING_ENABLED and BANK_FEED_ENABLED
 *  both default false, neither flow is mounted, and lib/statement-parse/ has no
 *  transport at all. The previous role-based list named "our payment processor"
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
 */
export const ANTHROPIC_NAME = "Anthropic PBC";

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
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "planned",
    registrationNumber: null,
    // STILL UNCONFIRMED, deliberately. The transfer ROUTE has been asserted as
    // the UK IDTA, which is consistent with what this entry already publishes —
    // but the open question was never the route, it is WHICH ANTHROPIC ENTITY
    // executed the agreement, and that is the string in `name` above, published
    // to data subjects. Anthropic Ireland Limited serves the EU, so "Anthropic
    // PBC" is an assumption until the Console or the accepted Commercial Terms
    // say otherwise. Naming the wrong legal person is a defective disclosure
    // even when the safeguard is right.
    confirmed: false,
    verifiedAgainst: null,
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
