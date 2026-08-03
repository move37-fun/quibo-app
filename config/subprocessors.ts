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
   * Whether `name`, `location` and `jurisdiction` have been verified against a
   * live source (a vendor dashboard or contract) rather than inferred.
   *
   * NOT cosmetic: test/subprocessors-confirmation.test.ts (added in a later
   * task) FAILS while any entry is `false`, which is what stops an unverified
   * country claim reaching the published privacy policy. A marker string inside
   * `location` would have rendered to customers, so the flag lives here instead.
   */
  confirmed: boolean;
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
    location: "Ireland (data stored in the EU; US-incorporated provider)",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    // Region must be read off the live project's Supabase dashboard, not
    // assumed from session memory of an earlier check (see task-1-report.md).
    confirmed: false,
  },
  {
    name: "Cloudflare, Inc.",
    purpose: "Website hosting and request routing",
    location: "Global edge network",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    // Global edge network is a documented product property, not an inference.
    confirmed: true,
  },
  {
    name: "Twilio Inc.",
    purpose: "Sending you SMS and WhatsApp messages",
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    // App sends via api.twilio.com, US1 — already recorded in CLAUDE.md.
    confirmed: true,
  },
  {
    name: ANTHROPIC_NAME,
    purpose: "Reading your bank and CIS statements to draft your claim",
    location: "United States",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "planned",
    // Which Anthropic entity executed the agreement is unverified, and that
    // decides whether the UK IDTA or the bare EU SCCs is the operative
    // transfer route (see docs/anthropic-dpa.md's CONFIRM list).
    confirmed: false,
  },
  {
    name: "Plaid Financial Ltd",
    purpose: "Connecting to your bank through FCA-regulated Open Banking",
    location: "United Kingdom",
    jurisdiction: "uk",
    transferMechanism: null,
    status: "planned",
    // FCA FRN 804718 (config/bank-feed.ts) proves Plaid Financial Ltd is
    // AUTHORISED, not that UK customer data stays in the UK: this file's own
    // doctrine (see the Jurisdiction comment above) is that a US-incorporated
    // parent with support/administrative access to UK-stored data is still a
    // transfer. Plaid Financial Ltd is a UK subsidiary of US-parented Plaid
    // Inc. CONFIRM whether Plaid Inc has support or administrative access to
    // UK customer data — if it does, this becomes a third-country transfer
    // needing a named safeguard, and jurisdiction/transferMechanism above
    // must be updated to match.
    confirmed: false,
  },
  {
    name: "Stripe Payments UK, Ltd.",
    purpose: "Taking the one-off fee when you file",
    location: "United Kingdom",
    jurisdiction: "uk",
    transferMechanism: null,
    status: "planned",
    // The contracting entity for a UK business is unverified — the name here
    // is the plan's tentative draft, not a confirmed fact (task-1-report.md).
    confirmed: false,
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
