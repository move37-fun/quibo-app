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
 *  off". ⚠️ STRIPE IS NO LONGER AN EXAMPLE OF IT: as of 19 Aug 2026 the launch
 *  cohort is chargeable at £10, so the mandate form renders for the next customer
 *  and Stripe's entry is `active`. The reason it was `planned` while
 *  BILLING_ENABLED was already `true` — every lead resolved to the free cohort, so
 *  no mandate form ever rendered — has been removed on purpose, not lapsed.
 *  BANK_FEED_ENABLED still defaults false, and Anthropic is the live example of
 *  built-but-dark. So read the STATUS field, never a config flag, to know who
 *  actually receives data. The previous role-based list named "our payment processor"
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
    location: "Ireland: AWS eu-west-1 (US-incorporated provider)",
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
    purpose: "Website hosting, request routing and PDF rendering",
    location: "Global edge network; PDF containers restricted to EU compute",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      "Workers global edge execution and Containers EU placement are documented product properties. Cloudflare DPA v6.4 (3 Apr 2026) covers processing and restricted transfers; EU compute does not imply EEA-only vendor access.",
  },
  {
    name: "Mailgun Technologies, Inc.",
    purpose: "Sending account sign-in and verification emails",
    location: "European Union message region (US-incorporated provider)",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    // Staging already sends real auth email through Mailgun. Publish the same
    // disclosure before switching the production Supabase project from SendGrid.
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      "Sinch Email privacy notice (2026) names Mailgun Technologies, Inc. as its US-based Mailgun company; " +
      "Sinch DPA v8 (29 Oct 2025) incorporates EU SCCs and the UK Addendum for restricted transfers. " +
      "auth.quibo.co.uk was created through Mailgun's EU API endpoint and is active there; Mailgun's API overview says message data stays in its chosen region.",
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
      "The app sends via api.twilio.com (US1 region), recorded in CLAUDE.md.",
  },
  {
    name: "WhatsApp LLC",
    purpose:
      "Sending and receiving your WhatsApp messages through Meta Cloud API",
    location:
      "United States and other countries where WhatsApp and its service providers operate",
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    // Direct Meta already processes the staging test recipient's contact data.
    // Keep Twilio disclosed while its remaining SMS paths are still present.
    status: "active",
    registrationNumber: null,
    confirmed: true,
    verifiedAgainst:
      "Verified 19 October 2026. WhatsApp Terms for WhatsApp Business Platform " +
      "(effective 23 September 2026), sections 1 and 6, identify the contracting " +
      "entity and global processing. WhatsApp's provider-region Help Center article " +
      "(faq.whatsapp.com/523679699550284/) explicitly assigns UK services to WhatsApp LLC. " +
      "Business Data Processing Terms section 3.i and the UK Data Transfer Addendum " +
      "(whatsapp.com/legal/business-data-transfer-addendum-uk, effective 27 April 2023) " +
      "incorporate the SCCs and UK Addendum. No EU-only hosting or access is claimed.",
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
      "Derived from the governing terms rather than read off the Console. If the account was ever " +
      "created under a non-UK address, re-check, because that would change the answer.",
  },
  {
    name: "ABLM Associates Ltd",
    purpose:
      "Reviewing the expenses and figures we prepare for you, as our accountant",
    location: "United Kingdom",
    jurisdiction: "uk",
    // Null because the recipient is UK-established, and the invariant in
    // config/subprocessors.test.ts is `transferMechanism !== null` iff
    // third-country. This is the first entry in the list for which no Art. 44
    // safeguard is needed at all.
    transferMechanism: null,
    // ⚠️ THE RECIPIENT IS THE FIRM, NOT AARON. Any colleague who can see the
    // screen is inside the same disclosure, and a data subject is entitled to
    // the legal person rather than the individual we happen to email.
    //
    // WHY THIS ENTRY EXISTS AT ALL. Aaron Burton is the accountant who signs
    // off the regulated figures throughout this repo, and from 21 Aug 2026 he
    // reviews real cases through the ADMIN DASHBOARD rather than by being sent
    // documents. Admin access is not narrow: `requireAdminApi` reaches every
    // live lead's PII, not only the cases he is asked about. That reverses the
    // 17 Aug 2026 rejection of a second admin on quibo-live, deliberately —
    // see docs/facebook-batch-readiness.md. Before this entry, app/privacy
    // §5 told a data subject we share their data "only with the service
    // providers who help us run Quibo" and then printed a list he was not on.
    //
    // ⚠️ `active` FROM THE MOMENT THE INVITE IS SENT, not from his first login.
    // Exactly the Stripe reasoning below: once he holds the credential there is
    // no later code change to hang this disclosure on, so waiting for evidence
    // of a first look would mean publishing after the fact or not at all.
    status: "active",
    registrationNumber: "15126877",
    confirmed: true,
    verifiedAgainst:
      "Companies House 15126877 (ABLM ASSOCIATES LTD, incorporated 10 Sep 2023): registered " +
      "office Regus Stuart House, St John Street, Peterborough PE1 5DD matches the footer of " +
      "ablm.co.uk, and Aaron Burton is a serving director (appointed 10 Sep 2023). BOTH facts " +
      "were needed: ABLM ASSOCIATES UK LTD (08210463) shares director Laurence Maynard and a " +
      "near-identical name, but sits at a different address and has no Aaron, so a name-only " +
      "match would have named the wrong legal person.",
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
    // ⚠️ FLIPPED TO "active" ON 19 AUG 2026, in the same change that wired the £10
    // launch-cohort price (config/billing.ts). Read the reasoning before reverting
    // it, because the honest status genuinely moved.
    //
    // The last thing keeping Stripe from receiving data was that every live lead
    // resolved to `first-20` and `isBillingEligible` refused that cohort, so
    // `needsCard` was never true and the mandate form never rendered. THAT IS GONE:
    // the launch cohort is now chargeable at £10, so the ~28 live `first-20` leads
    // are chargeable, and the next customer to reach the authorise step saves a card
    // — sending their email and card details to Stripe. Nothing else has to happen
    // first: no flag, no counter, no deploy.
    //
    // So this deploy IS the one that makes Stripe a recipient, and it is the LAST
    // deploy able to say so. The comment before it spelled out exactly this hazard —
    // "the first customer whose card reaches Stripe can arrive with NO code change
    // and NO deploy to hang this disclosure on, which means this entry can go stale
    // silently" — and its stated trigger ("watch `return_authorizations` approaching
    // 20") is now wrong, because reaching the paid cohort is no longer what makes
    // someone chargeable.
    //
    // ⚠️ AND A COMPETING ARGUMENT FOR KEEPING THIS "planned" DID NOT SURVIVE, which
    // is worth recording because it is the more careful-sounding of the two. Landing
    // the same day (#335), it reasoned: `PAID_COHORT_ASSIGNMENT_ENABLED` means the
    // paid cohort cannot be assigned without a human flipping a line, so there is
    // "once again a reviewable change to publish this disclosure alongside" — flip to
    // "active" in that PR, not before. That holds ONLY while PAID_COHORT is the sole
    // route to Stripe. It no longer is: the LAUNCH cohort is chargeable at £10, needs
    // no flag flipped, and is what every live lead already resolves to. Waiting for
    // the paid-cohort gate would mean disclosing after the ~28 first-20 leads had
    // already handed over cards.
    //
    // Yes, `payments` was 0 rows on quibo-live when this flipped, so for a short
    // while this names a recipient before the first card actually arrives. That is
    // the header's "alarming direction" error and it is the right way round to be
    // wrong for a PAYMENT PROCESSOR the customer is about to be asked to pay: the
    // alternative is a privacy page that understates who receives card data at the
    // moment it starts receiving it, which is the compliance gap. Do not flip this
    // back to "planned" to make it tidy — only if the charge path is genuinely closed
    // again, which now takes BOTH `INTRODUCTORY_PRICING_ACTIVE` false (shutting the
    // launch cohort out) AND `PAID_COHORT_ASSIGNMENT_ENABLED` false.
    //
    // ⚠️ TWO PREMISES ABOVE HAVE SINCE MOVED, and the conclusion is unchanged by both
    // — recorded so nobody re-derives "planned" from the newer state. (1) `payments`
    // is no longer 0 on quibo-live (2 rows at 1 Sep 2026, both rehearsals), so the
    // "before the first card arrives" caveat has simply expired. (2) The £10 launch
    // offer CLOSED on 29 Aug 2026: `PAID_COHORT_ASSIGNMENT_ENABLED` is now TRUE and
    // `LAUNCH_COHORT_ALLOWANCE` is 0, so every new lead resolves to PAID_COHORT and
    // is charged the £49/£99 bands. The competing "wait for the paid-cohort gate"
    // argument is therefore moot rather than refuted — that gate is open, and this
    // disclosure preceded it, which is the order it needed to be in. Closing the
    // charge path again would now take `PAID_COHORT_ASSIGNMENT_ENABLED` false AND
    // `INTRODUCTORY_PRICING_ACTIVE` false — note the first of those, alone, reopens
    // the £10 rather than closing anything.
    status: "active",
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
  {
    name: "n8n GmbH",
    // Watches the Google Sheet that Meta's Instant Form / Google Sheets
    // integration writes to, and calls POST /api/leads/from-lead-form. Every
    // Facebook lead's name, phone number and email address therefore transits
    // n8n's infrastructure before it reaches Quibo.
    //
    // n8n CLOUD, not self-hosted — confirmed by Gabriel, 28 Aug 2026.
    // Self-hosted would not make n8n a sub-processor at all (the workflow
    // would run on our own infrastructure); do not soften or remove this
    // entry if the deployment model is ever assumed rather than checked
    // against the live n8n workspace.
    purpose:
      "Lead-capture automation via n8n Cloud, forwarding your name, mobile number and email address from a Facebook lead form to Quibo",
    // NAMES THE REGION as of 1 Sep 2026. This used to read plain "European
    // Union", on the correct reasoning that no cited source named a hosting
    // provider — n8n's Security page claims only "hosted in the European
    // Union". A source now does: n8n staff, on n8n's own community forum,
    // "We currently use Azure Germany West Central, which is Frankfurt am
    // Main, Germany" (see verifiedAgainst).
    //
    // ⚠️ TREAT THIS AS WEAKER EVIDENCE THAN THE REST OF THIS ENTRY, and do not
    // promote it to a contractual commitment. It is a forum answer, not the DPA
    // or the Security page; it is dated 9 Jan 2023, nearly four years old; and
    // its "currently" is explicitly time-bound. It also does not say whether
    // every Cloud tenant is in that region, so it is a platform statement we
    // are applying to our tenant. Re-check it if a customer ever relies on the
    // region specifically, and prefer a written answer about OUR workspace.
    location:
      "Germany: Microsoft Azure Germany West Central, Frankfurt am Main",
    // STILL third-country, and naming the region does NOT change that — this
    // is the tempting wrong move, so it is spelled out. The classification
    // rested on TWO unestablished facts, and the Frankfurt answer settles only
    // the second:
    //
    //   1. whether n8n GmbH has a US parent or affiliate with support access
    //      to the data — STILL NOT ESTABLISHED. The DPA's clause 8 names
    //      subcontractors only generically, via a live list nobody has opened.
    //   2. which physical region processes our data — now answered (Frankfurt),
    //      on the weak, dated evidence flagged above.
    //
    // Fact 1 alone is sufficient to keep `third-country`, and it is the fact
    // that actually bears on jurisdiction: access, not storage. Mirrors
    // Supabase, which stays third-country despite EU storage. `adequate` would
    // be the assumption this file's own header warns against ("storage inside
    // an adequate jurisdiction does NOT by itself make a vendor adequate").
    // Over-disclosing the safeguard is the safe direction; under-disclosing it
    // is the Art. 13(1)(f) gap this file exists to close.
    jurisdiction: "third-country",
    transferMechanism: SCCS_PLUS_UK_ADDENDUM,
    status: "active",
    registrationNumber: "HRB 212509 B",
    confirmed: true,
    verifiedAgainst:
      "n8n's sample Data Processing Agreement (linked from n8n.io/legal/data-processing-agreement/, " +
      "Data_Processing_Agreement_n8n_Sample_590c8d703d.pdf), clause 1.1: \"'n8n' means N8N GMBH " +
      "trading as n8n incorporated and registered in Germany with company number HRB 212509 B " +
      'whose registered office is at Novalisstraße 10, 10115 Berlin, Germany", matching the ' +
      "Imprint (n8n.io/imprint/) and the DPA's own page-footer entity block. Clause 7.1 names the " +
      'safeguard: "the SCCs ... shall be considered a part of this Agreement ... For data ' +
      "transfers subject to UK GDPR, the parties shall incorporate the UK Addendum to the SCCs " +
      "issued by the UK Information Commissioner's Office\"; Appendix A states n8n's \"legal " +
      'basis for Processing outside the EEA" as "Standard Contractual Clauses". Location recorded ' +
      'as "Germany: Microsoft Azure Germany West Central, Frankfurt am Main". Two sources: ' +
      "n8n's Security page (n8n.io/legal/security/), \"the data stored by the platform, is " +
      'currently hosted in the European Union", which names no provider; and, for the region ' +
      "and provider, an n8n staff answer on n8n's own community forum " +
      '(community.n8n.io/t/n8n-cloud-hosting-location/21621), "We currently use Azure Germany ' +
      'West Central, which is Frankfurt am Main, Germany". THAT SECOND SOURCE IS WEAKER THAN ' +
      "the rest of this entry and is labelled as such: a forum post rather than the DPA or a " +
      'legal page, dated 9 Jan 2023, phrased "currently", and silent on whether it holds for ' +
      "every Cloud tenant. Recorded `third-country` rather than `adequate` because ONE fact " +
      "remains NOT established: whether n8n GmbH has a US parent or affiliate with support " +
      "access to the data (the DPA's clause 8 names subcontractors only generically, via a live " +
      "list this check did not open). That fact concerns ACCESS rather than storage, so knowing " +
      "the region does not answer it. Deployment model: n8n CLOUD, not self-hosted, confirmed " +
      "by Gabriel on 28 Aug 2026; region corrected on 1 Sep 2026.",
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
