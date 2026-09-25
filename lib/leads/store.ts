/**
 * Lead persistence.
 *
 * Everything that captures a lead goes through `LeadStore`. Use `getLeadStore()`
 * (server-side) to get the right implementation: a Supabase-backed store when
 * the environment is configured, otherwise the in-memory stub (local dev /
 * tests). Call sites never branch on the implementation.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
// `leads.tax_region` is free-form text at the database level, so it is validated
// on the way out rather than cast — see `taxContextFor`.
import { isTaxRegion, type TaxRegion } from "@/config/tax-rates";
// One definition of how `leads.declared_monthly_pay` is read: the column is
// `numeric`, so PostgREST hands it back as a string or a number, and both this
// store and the estimate page choose what a subbie sees on that value.
import { parseDeclaredMonthlyPay } from "@/lib/estimate/store";
import type { ConsentMethod } from "@/lib/leads/consent-method";
// Shared with findAdoptableCases, which needs the identical ilike/escape pair for the
// same reason: a caller-supplied email, matched case-insensitively, must not be
// treated as a wildcard pattern. See that file's doc comment on the function.
import { escapeForIlike } from "@/lib/live-questions/adopt";
import { getServiceSupabase } from "@/lib/supabase/server";
// Type-only: `lib/upload/authorize-code.ts` owns the crypto (Web Crypto,
// timing-safe compare) and this store owns persistence only. `import type` is
// erased at compile time, so this creates no cycle even though that module
// will need nothing back from here.
import type { StoredAuthorizeCode } from "@/lib/upload/authorize-code";

export interface Lead {
  /** Trade product the lead came from, e.g. "plumber". */
  product: string;
  /**
   * The originating JOURNEY: the calculator slug / page for a web capture, or
   * `IMPORTED_SOURCE` ('meta_lead_ads') for an imported cohort, which never saw a
   * calculator. Deliberately NOT the campaign — that is `campaign` below.
   */
  source: string;
  /**
   * Campaign name for an imported cohort (e.g. 'Quibo_UK_First20_Leads'). Set ONLY by
   * scripts/import-lead-cohort.ts; a web capture has no campaign and leaves it absent.
   * Never read from a request body — /api/leads is the web path by definition, and a
   * caller that could name its own campaign could fabricate attribution it never earned
   * (same reasoning as `consentMethod`).
   */
  campaign?: string;
  /**
   * Billing cohort — the value `isBillingEligible` gates on, so it decides whether
   * this person can be charged AND HOW MUCH (£10 for the launch cohort, the £49/£99
   * bands for the paid one). Server-determined and NEVER read from a request body,
   * for the same reason as `campaign` and `consentMethod` above, only with money at
   * stake: a caller able to name its own cohort would be choosing its own price.
   * Absent means not chargeable — `isBillingEligible` refuses NULL — and it is
   * assigned on first use by `resolveCohortForLead`, never by a client.
   */
  cohort?: string;
  name: string;
  mobile: string;
  email: string;
  /** Explicit consent to be contacted. */
  consent: boolean;
  /** ISO-8601 timestamp of the moment consent was given (form submission time). */
  consentAt: string;
  /**
   * HOW that consent was obtained. REQUIRED, deliberately: `consent: true` on its own
   * cannot be defended (UK GDPR Art. 7(1) — the controller must show who, when, what
   * they were shown and how), and making this optional is how a new call site ends up
   * writing an unattributable consent. Server-determined — never taken from a request
   * body, or a client could claim its consent came from somewhere it didn't.
   */
  consentMethod: ConsentMethod;
  /**
   * The platform's own identifier for the consent event — for an imported Meta lead-ads
   * cohort, the leadgen id. Uniquely indexed where present, which is what makes
   * re-importing a cohort idempotent. Absent for web captures, where this row is itself
   * the record.
   */
  consentEvidenceRef?: string;
  /**
   * Which version of OUR wording the user agreed to
   * (config/consent-statements.ts → `WEB_CONSENT_STATEMENT.version`). A version key
   * rather than a byte snapshot because our copy lives in git. Absent for imports, which
   * snapshot the platform's verbatim wording on their batch instead.
   */
  consentStatementVersion?: string;
  /**
   * The LIVE permission state for messaging this subbie on WhatsApp — not merely a
   * capture-time answer, because the statement that grants it can outlive the row it was
   * given on (a future STOP or staff action can move it to `false` later).
   *
   * THREE-STATE, and the absent case is the reason this is not a plain boolean:
   *   true  = agreed via WEB_CONSENT_STATEMENT, which now names WhatsApp as one of the
   *           channels for the service — every new web capture since the 2026-08-26
   *           version bump sets this unconditionally, because reaching `/api/leads` with
   *           `consent: true` means they agreed to that exact sentence.
   *   null  = NEVER ASKED — every pre-existing row and every imported cohort, whose
   *           consent wording (where recoverable at all) predates WhatsApp being named.
   *   false = withdrawn, via a future STOP or staff action — the one state that must
   *           stop a WhatsApp send.
   * ENFORCED by lib/whatsapp/opt-in.ts, wired into POST /api/admin/whatsapp/send: an
   * explicit `false` refuses the send with a 403, `null`/`undefined` allow, and the rule
   * governs the WhatsApp channel only — a decline never blocks an SMS, since the main
   * consent statement already covers "phone, text, WhatsApp or email".
   *
   * OPTIONAL rather than required like `taxYear`, because the cohort importer has no
   * answer to give and never will. A default of `false` would convert people who were
   * never asked into people who said no, which is a false record in the direction that
   * looks responsible.
   */
  whatsappOptIn?: boolean;
  /**
   * The `lead_import_batches` row carrying this lead's cohort-level provenance (form,
   * campaign, consent wording, export file, who imported it). Absent for organic web
   * captures.
   */
  importBatchId?: string;
  /** Captured from `?ref=` on the URL, if present. */
  ref?: string;
  /**
   * Anonymous browser session id (cookie qb_sid) at capture time. Stamped onto the
   * row so anonymous `calc_done` events for this session can be joined to the lead.
   */
  sessionId?: string;
  /**
   * Free-text trade the subbie typed on the "Other" calculator capture step
   * ("window fitter", "scaffolder", …). Follow-up metadata only — never read by
   * the calculation engine and never feeds the estimate. Absent for named trades.
   */
  selfDescribedTrade?: string;
  /**
   * Tax year the subbie is claiming for ("2024/25", "2023/24", …), chosen on the
   * calculator's tax-year selector.
   *
   * REQUIRED, and `leads.tax_year` is NOT NULL to match. Still never read by the
   * calculation engine and still never feeds the estimate (the on-screen figure is
   * always computed on the signed-off 2025/26 rates) — but it stopped being merely
   * follow-up metadata: the admin categorise route refuses a lead without one (409
   * lead_missing_tax_year) because every proposal it writes is stamped with the year
   * whose rules it was made under, and lib/recompute refuses a year it holds no
   * signed-off figures for. A lead with no year can't be worked, so it can't be
   * captured. Required here rather than defaulted so a new call site that has no
   * year to offer is a compile error, not a silent assumption about which year's
   * rules the subbie's claim runs under.
   *
   * Validated against TAX_YEAR_OPTIONS at the API boundary (`isTaxYearOption`), not
   * typed as that union: the calculator's state is a plain `useState<string>`.
   */
  taxYear: string;
  /**
   * Whether `taxYear` was ANSWERED by the subbie or ASSUMED by us.
   *
   * 'stated'  — the subbie chose it on the calculator's selector.
   * 'assumed' — we defaulted it, because the capture surface could not ask. The
   *             Facebook lead form collects name, phone and email only.
   * absent    — the row predates this field.
   *
   * `taxYear` stays REQUIRED and this stays optional: the point is not to make a
   * missing year legal, it is to keep a supplied-but-guessed year findable. An
   * assumed year is not wrong yet — 2025/26 is the only year with signed-off
   * figures, so it is the only year lib/recompute can process anyway — but it is
   * unconfirmed, and confirming it is a real follow-up.
   */
  taxYearSource?: "stated" | "assumed";
  /**
   * Income tax regime the estimate was computed against ("rest_of_uk" |
   * "scotland"), chosen on the calculator.
   *
   * NOT follow-up metadata, unlike `taxYear` above: this one SELECTED THE BAND
   * TABLE behind the figure the subbie was shown (Scotland's income tax is
   * devolved), so it is what makes that figure reproducible. Absent for leads
   * captured before the question existed — which all used rest-of-UK bands, but
   * are left absent rather than assumed, so "never asked" stays distinguishable
   * from "answered rest-of-UK".
   */
  taxRegion?: string;
  /**
   * Capital items entered in the calculator's advanced block (£): assets bought
   * and assets sold this year. CAPTURE ONLY — never read by the calculation
   * engine and never feed the estimate. Capital assets have no single tax
   * treatment (AIA in-year / written-down carry-forward / no claim), so they're
   * stored raw for the accountant to apply the right treatment case by case.
   * Absent when the subbie leaves them blank.
   *
   * TODO(handoff): surface asset_purchases / asset_disposals to the accountant
   * handoff when it's built (not yet — see CLAUDE.md). Capture-only; the engine
   * never touches them.
   */
  assetPurchases?: number;
  assetDisposals?: number;
  /**
   * Monthly pay the subbie declared on the Facebook lead form, so the estimate page
   * reached from their WhatsApp link can show a figure without one ever appearing in
   * a URL. Absent for every other capture surface: the calculator asks the same
   * question but keeps its answer in sessionStorage, never on the lead.
   *
   * ⚠️ AS RECEIVED — NET OF CIS, AND FOR ONE MONTH. `annualGrossFromMonthlyNet`
   * multiplies it by 12 and divides by 1 − DEFAULT_CIS_RATE. A gross figure here is
   * grossed up twice (~25% too big) and an annual one is multiplied by 12 again (~15x
   * too big); both look plausible on screen and neither errors, which is why the
   * calculator's storage key was renamed AND version-bumped rather than reused.
   *
   * Unlike every other lead-form answer we store (cis_status, income_band,
   * already_filed) this is NOT follow-up metadata — it drives a customer-facing
   * estimate. Absent means the form never asked, which the estimate page treats as
   * "ask them", never as zero.
   */
  declaredMonthlyPay?: number;
  /** Waitlist membership and offer are server-owned; these fields are never read from a request body. */
  waitlistJoinedAt?: string;
  waitlistNoticeVersion?: string;
  waitlistDiscountPercent?: 50;
  waitlistInviteStatus?: "pending";
  waitlistEstimateInputs?: Record<string, unknown>;
}

/** Result of a capture attempt. */
export interface SaveLeadResult {
  ok: boolean;
  id?: string;
  error?: string;
  /**
   * The insert was rejected by `leads_consent_evidence_ref_key` — this
   * `consentEvidenceRef` is already on a row, so this consent event has been captured
   * before.
   *
   * NOT a failure to the lead-form caller: it is how "we have already processed this
   * leadgen id" is detected, and it is what stops a retried n8n run messaging a real
   * person twice. Surfaced as a distinct field rather than folded into `error` because
   * the caller has to branch on it — see lib/lead-form/intake.ts, where it is the one
   * outcome that must NOT send. `id` carries the EXISTING row's id where it could be
   * re-read.
   *
   * `ok` stays false: nothing was written by this call.
   */
  duplicateEvidenceRef?: boolean;
  /** A concurrent insertion already enrolled this address on the waitlist. */
  duplicateWaitlistEmail?: boolean;
}

/** Postgres unique-violation SQLSTATE. */
const UNIQUE_VIOLATION = "23505";

/**
 * The partial unique index on `leads.consent_evidence_ref` (created in
 * supabase/migrations/20260729120000_lead_consent_provenance.sql, live in production).
 * Matched by NAME so any OTHER unique violation still reads as a genuine failure rather
 * than being mistaken for an already-seen consent event.
 */
const EVIDENCE_REF_INDEX = "leads_consent_evidence_ref_key";
const WAITLIST_EMAIL_INDEX = "leads_waitlist_email_unique";

/**
 * Whether a Supabase insert error is that index rejecting a repeat consent event.
 *
 * PostgREST does not expose the constraint name as its own field, so the index name is
 * matched inside the message/details prose Postgres puts it in. Guarded by the SQLSTATE
 * first, so the prose match can only ever narrow a unique violation, never invent one.
 */
function isDuplicateEvidenceRef(error: {
  code?: string;
  message?: string;
  details?: string | null;
}): boolean {
  if (error.code !== UNIQUE_VIOLATION) return false;
  return `${error.message ?? ""} ${error.details ?? ""}`.includes(
    EVIDENCE_REF_INDEX,
  );
}

export interface LeadStore {
  save(lead: Lead): Promise<SaveLeadResult>;
  /**
   * The lead's billing cohort, or null when it has none / the lead is unknown.
   *
   * Deliberately narrow: billing needs exactly this one field, so this returns the
   * cohort rather than the lead. A general `get(id)` would hand every caller the
   * name, mobile, email and consent record too, and the point of the billing path
   * is that it never touches PII.
   */
  cohortFor(leadId: string): Promise<string | null>;
  /**
   * Set the billing cohort ONLY if the lead has none yet, and return the cohort that
   * is actually stored afterwards — which may be a value another request wrote first.
   *
   * Write-once on purpose: a cohort decides a customer's price, so re-deciding it
   * later (as the served-client count grows) would re-price someone who has already
   * signed up. The condition lives in the WHERE clause rather than in a read-then-
   * write, so two concurrent requests cannot land two different cohorts.
   */
  assignCohortIfUnset(leadId: string, cohort: string): Promise<string | null>;
  /**
   * The lead's email address, or null when the lead is unknown.
   *
   * Deliberately narrow, exactly like `cohortFor` above: POST /api/upload/sign-in-link
   * needs exactly this column to hand to `signInWithOtp`, and a general `get(id)` would
   * hand it the name, mobile and consent record it has no use for. An unknown lead
   * returns null rather than raising, which is what lets that route give an unknown
   * token the same response as a real one with no email on file.
   */
  emailFor(leadId: string): Promise<string | null>;
  /**
   * The lead's name as captured, or null when the lead is unknown.
   *
   * Narrow for exactly the reason `emailFor` and `cohortFor` are: the journey header
   * needs this one column to greet the subbie, and a general `get(id)` would hand it
   * their mobile, email and consent record as well.
   *
   * ⚠️ THIS IS THE FIRST READER THAT PUTS A NAME ON A PRE-SIGN-IN PAGE, and that was
   * previously an absolute. Added 22 Sep 2026 for the journey header (Gabriel: "display
   * a friendly greeting using the user's full name"), which renders on the tokenised
   * `/upload/[token]/*` steps. Weigh that before adding a caller:
   *
   * - Those URLs are already CREDENTIALS. The claim behind them holds a UTR, an NI
   *   number, parsed bank statements and bank details, so a forwarded link discloses
   *   far more than a first name. That is what makes the greeting proportionate, NOT a
   *   judgement that names are unimportant.
   * - ⛔ IT IS NOT PROPORTIONATE EVERYWHERE. `fillPreviewReturnPdf` strips identity
   *   twice on purpose and renders no name at all; that surface must stay nameless, and
   *   the absence of a name reader is no longer what protects it.
   *
   * A read failure returns null, and the header simply drops the greeting rather than
   * greeting nobody.
   */
  nameFor(leadId: string): Promise<string | null>;
  /**
   * The tax year this lead was captured for, or null when the lead is unknown.
   *
   * Narrow for the same reason as `emailFor` and `cohortFor`: the token-proved
   * answers path needs exactly this column, and a general `get(id)` would hand
   * it the name, mobile, email and consent record it has no business reading.
   *
   * ⚠️ NULL MUST NEVER BE DEFAULTED TO THE CURRENT YEAR by a caller. A subbie
   * can be claiming up to four years back and the year is never shown on
   * screen, so a guess here is an invisible misattribution on every answer and
   * on the `expense_method_locks.first_tax_year` that records which year a
   * mileage-vs-actuals choice was locked for. `POST /api/dashboard/answers`
   * returns `lead_missing_tax_year` instead — the same refusal the session path
   * already makes off `AdoptableCase.taxYear`.
   *
   * `leads.tax_year` has been NOT NULL since 20260812120000, so in practice
   * null here means the lead does not exist. Both readings take the same
   * refusal, which is what keeps an unknown lead indistinguishable from a
   * legitimate one with nothing on file.
   */
  taxYearFor(leadId: string): Promise<string | null>;
  /**
   * The tax year AND the region this lead was captured for, or null when the
   * lead is unknown (or the read failed).
   *
   * Deliberately a SECOND narrow reader rather than a widening of `taxYearFor`:
   * that one has a live caller which needs only the year, and recompute needs
   * both. Two columns and no more — `POST /api/dashboard/authorize`'s
   * token branch needs exactly these to snapshot a figure, and a general
   * `get(id)` would hand it the name, mobile, email and consent record it has
   * no business reading.
   *
   * ⚠️ NEITHER FIELD MAY BE DEFAULTED BY THIS STORE. A null year is refused by
   * the caller for the reason `taxYearFor` spells out. A null region means
   * "never captured", and only the CALL SITE decides what to do with that — the
   * dashboard's own session path falls back to `DEFAULT_TAX_REGION` on
   * `AdoptableCase.taxRegion`, and the two paths must agree because they
   * compute the same return. Folding the fallback in here would also hide a
   * genuinely unrecognised stored region behind rest-of-UK bands.
   *
   * The region is VALIDATED, never cast: `leads.tax_region` is free-form text
   * at the database level, so an unrecognised value reads as "not captured"
   * rather than smuggling a bogus region past `isSupportedTaxRegion`. Same
   * treatment `findAdoptableCases` gives the identical column.
   */
  taxContextFor(
    leadId: string,
  ): Promise<{ taxYear: string | null; taxRegion: TaxRegion | null } | null>;
  /**
   * When a sign-in link was last emailed for this lead, or null if never.
   *
   * The read half of the per-lead throttle on POST /api/upload/sign-in-link. Narrow
   * for the same reason as `emailFor` and `cohortFor`: that route needs this one
   * column and nothing else about the lead.
   *
   * ⚠️ NULL MEANS NEVER SENT — the common case, including every lead predating the
   * column — so it must read as "may send". An unknown lead also returns null, which
   * is deliberate: it collapses into the same branch as a lead with no email, and the
   * route's no-enumeration property depends on unknown ids being indistinguishable.
   */
  lastSignInLinkSentAt(leadId: string): Promise<string | null>;
  /**
   * Stamp that a sign-in link was just emailed for this lead.
   *
   * ⚠️ CALLED ONLY AFTER A SEND ACTUALLY SUCCEEDED, never before. Recording up front
   * would be the stronger anti-abuse posture but it fails worse: a send that then
   * errors would consume the window, and the next press would take the throttle branch
   * and return the SUCCESS-shaped response for mail that never left. See the migration
   * 20260910120000_leads_sign_in_link_throttle.sql for the full reasoning.
   *
   * Never throws: a lost stamp costs one extra permitted email, which is strictly
   * better than turning a delivered link into a 502.
   */
  recordSignInLinkSent(leadId: string): Promise<void>;
  /**
   * When a return-to-journey link was last sent for this lead, or null if never.
   *
   * The read half of the per-lead throttle on the Stage 2 return-link send. Narrow for
   * the same reason as `lastSignInLinkSentAt` and its siblings above: the caller needs
   * this one column and nothing else about the lead.
   *
   * ⚠️ NULL MEANS NEVER SENT — the common case, including every lead predating the
   * column — so it must read as "may send". An unknown lead also returns null, which
   * collapses into the same branch as a lead with nothing on file, for the same
   * no-enumeration reasoning as `lastSignInLinkSentAt`.
   */
  lastReturnLinkSentAt(leadId: string): Promise<string | null>;
  /**
   * Stamp that a return-to-journey link was just sent for this lead.
   *
   * ⚠️ CALLED ONLY AFTER A SEND ACTUALLY SUCCEEDED, never before — same reasoning as
   * `recordSignInLinkSent`: claiming the window up front would let a send that then
   * fails consume it anyway, so the next attempt would take the throttle branch and
   * report success for a link that never went out. See
   * 20260915120000_leads_return_link_throttle.sql for the full reasoning.
   *
   * Never throws: a lost stamp costs one extra permitted send, which is strictly
   * better than turning a delivered link into a failure response.
   */
  recordReturnLinkSent(leadId: string): Promise<void>;
  /** When the statement-ready text was last delivered, or null if never. */
  lastParseReadySentAt(leadId: string): Promise<string | null>;
  /** Stamp a successful statement-ready text. Never called before delivery. */
  recordParseReadySent(leadId: string): Promise<void>;
  /**
   * Find the most recent lead captured under `email`, case-insensitively — the lookup
   * `POST /api/leads` uses (Stage 2, "one lead per email") to recognise a returning
   * subbie instead of creating a second lead for them. Task 5 is the caller.
   *
   * Matches case-insensitively and on a trimmed value: only the cohort importer
   * lower-cases an address on write, so `/api/leads` and the lead-form path leave
   * stored casing inconsistent by construction, and a case-sensitive match would
   * create a duplicate lead for "Dave@Example.com" when "dave@example.com" is already
   * on file — the exact bug this stage exists to fix.
   *
   * Live data already contains duplicates from the imported cohorts, so the result is
   * made deterministic: the most recently captured matching lead, never an arbitrary
   * one.
   *
   * A read failure returns null, which routes the caller to the INSERT branch —
   * deliberately the opposite posture from `emailFor` and its siblings above: creating
   * a second lead on a transient read failure is recoverable, whereas refusing capture
   * over it loses the subbie entirely.
   */
  findLeadByEmail(email: string): Promise<{
    id: string;
    mobile: string | null;
    declaredMonthlyPay: number | null;
  } | null>;

  /**
   * This lead's mobile, captured. FREE TEXT: `leads.mobile` is stored raw by
   * `POST /api/leads`, so every caller normalises with `normalizeE164` before
   * dialling. Narrow on purpose, like `emailFor`: deliberately no
   * general `get(id)` handing out the whole record to a caller that only
   * needs one column.
   */
  mobileFor(leadId: string): Promise<string | null>;
  /** The outstanding authorise code, or all-nulls when none. */
  authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null>;
  /**
   * Store a freshly minted code, REPLACING any outstanding one and resetting
   * the attempt count to 0. Minting is also what clears a burned code, which
   * is why the customer is told to request a new one rather than try again.
   *
   * Returns whether the write succeeded. The mint route MUST check this and
   * refuse before texting the code on `false` — a code that arrives but was
   * never saved leaves the customer with a number the authorise tap can never
   * accept, and "ask for a new code" only repeats the same failure. A caller
   * that ignores the return value reintroduces that loop.
   */
  saveAuthorizeCode(
    leadId: string,
    hash: string,
    expiresAt: string,
  ): Promise<boolean>;
  /**
   * Record one wrong guess, but only if the stored count still equals `from`.
   * Returns whether the caller won the update. Optimistic concurrency, not
   * read-then-write: two parallel requests that both read 4 must not both
   * proceed, which is exactly how the attempt limit gets brute-forced past.
   */
  countAuthorizeCodeAttempt(leadId: string, from: number): Promise<boolean>;
  /** Burn the outstanding code by nulling its hash. */
  burnAuthorizeCode(leadId: string): Promise<void>;
  /**
   * When an authorise code was last texted for this lead, or null if never.
   *
   * ⚠️ ASYMMETRIC WITH `authorizeCodeFor` ABOVE ON PURPOSE. This is the read
   * half of a resend THROTTLE: a failed/unknown read returns null, which
   * PERMITS the send — a duplicate text is cheap, so a database blip must not
   * block a subbie waiting on their code. `authorizeCodeFor` is the read half
   * of a CREDENTIAL check: a failed read there returns null too, but the
   * caller must REFUSE to authorise on it — waving someone through because we
   * could not read what code they should have typed must never happen. Both
   * methods return null on failure; what differs is what the caller does with
   * it. Do not "tidy" these into the same semantics.
   */
  lastAuthorizeCodeSentAt(leadId: string): Promise<string | null>;
  /** Stamp a successful send. Called only after Twilio accepted the message. */
  recordAuthorizeCodeSent(leadId: string): Promise<void>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev and wiring up the UI; replace before launch.
 */
class MemoryLeadStore implements LeadStore {
  private leads: (Lead & { id: string })[] = [];
  private seq = 0;

  async save(lead: Lead): Promise<SaveLeadResult> {
    if (!lead.consent) {
      return { ok: false, error: "Consent is required to capture a lead." };
    }
    // Stand in for the partial unique index the Supabase store relies on. Without it
    // the idempotency the lead-form intake depends on would hold in production and
    // quietly not hold in local dev — where a retried n8n run would message the same
    // person twice, which is precisely the failure the index exists to prevent.
    if (lead.consentEvidenceRef) {
      const existing = this.leads.find(
        (l) => l.consentEvidenceRef === lead.consentEvidenceRef,
      );
      if (existing) {
        return {
          ok: false,
          duplicateEvidenceRef: true,
          id: existing.id,
          error: "This lead has already been captured.",
        };
      }
    }
    if (
      lead.waitlistJoinedAt &&
      this.leads.some(
        (existing) =>
          existing.waitlistJoinedAt &&
          existing.email.trim().toLowerCase() ===
            lead.email.trim().toLowerCase(),
      )
    ) {
      return { ok: false, duplicateWaitlistEmail: true };
    }
    const id = `lead_${++this.seq}`;
    this.leads.push({ ...lead, id });
    // Visible in dev so we can confirm the flow without a DB.
    // eslint-disable-next-line no-console
    console.info("[leads] saved (stub, not persisted)", { id, ...lead });
    return { ok: true, id };
  }

  async cohortFor(leadId: string): Promise<string | null> {
    return this.leads.find((l) => l.id === leadId)?.cohort ?? null;
  }

  async emailFor(leadId: string): Promise<string | null> {
    return this.leads.find((l) => l.id === leadId)?.email ?? null;
  }

  async nameFor(leadId: string): Promise<string | null> {
    return this.leads.find((l) => l.id === leadId)?.name ?? null;
  }

  async taxYearFor(leadId: string): Promise<string | null> {
    return this.leads.find((l) => l.id === leadId)?.taxYear ?? null;
  }

  async taxContextFor(
    leadId: string,
  ): Promise<{ taxYear: string | null; taxRegion: TaxRegion | null } | null> {
    const lead = this.leads.find((l) => l.id === leadId);
    // Null for an unknown lead, matching the Supabase store, so a caller cannot
    // tell an unknown lead from one with nothing on file.
    if (!lead) return null;
    return {
      taxYear: lead.taxYear ?? null,
      // Validated, not cast: `Lead.taxRegion` is a plain string here too.
      taxRegion: isTaxRegion(lead.taxRegion) ? lead.taxRegion : null,
    };
  }

  /**
   * Throttle stamps, deliberately OUTSIDE `leads`: this is not part of a captured
   * lead, it is a record of something we later did to one. The Supabase store keeps
   * it as a column for query convenience; here a side map says the same thing
   * without widening the `Lead` shape that capture writes.
   */
  private readonly signInLinkSentAt = new Map<string, string>();

  async lastSignInLinkSentAt(leadId: string): Promise<string | null> {
    return this.signInLinkSentAt.get(leadId) ?? null;
  }

  async recordSignInLinkSent(leadId: string): Promise<void> {
    this.signInLinkSentAt.set(leadId, new Date().toISOString());
  }

  /**
   * Return-link throttle stamps. A SEPARATE side map from `signInLinkSentAt` above,
   * for the same reason the migration adds a separate column: the two messages are
   * independent facts, and sharing one map would let one silently suppress the other.
   */
  private readonly returnLinkSentAt = new Map<string, string>();
  private readonly parseReadySentAt = new Map<string, string>();

  async lastReturnLinkSentAt(leadId: string): Promise<string | null> {
    return this.returnLinkSentAt.get(leadId) ?? null;
  }

  async recordReturnLinkSent(leadId: string): Promise<void> {
    this.returnLinkSentAt.set(leadId, new Date().toISOString());
  }

  async lastParseReadySentAt(leadId: string): Promise<string | null> {
    return this.parseReadySentAt.get(leadId) ?? null;
  }

  async recordParseReadySent(leadId: string): Promise<void> {
    this.parseReadySentAt.set(leadId, new Date().toISOString());
  }

  async findLeadByEmail(email: string): Promise<{
    id: string;
    mobile: string | null;
    declaredMonthlyPay: number | null;
  } | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    // Case-insensitive, trimmed match — the same rule the Supabase store applies via
    // `ilike`, so the two implementations cannot disagree about what "the same
    // address" means. No wildcard escaping needed here: this is a plain string
    // comparison rather than a LIKE pattern, so `%`/`_` carry no special meaning.
    const matches = this.leads.filter(
      (l) => l.email.trim().toLowerCase() === normalized,
    );
    if (matches.length === 0) return null;
    // Most recent first, mirroring the Supabase store's
    // `order("created_at", { ascending: false }).limit(1)`. The array is append-only
    // in insertion order, so "most recent" is simply the last match.
    const newest = matches[matches.length - 1];
    return {
      id: newest.id,
      mobile: newest.mobile ?? null,
      declaredMonthlyPay: newest.declaredMonthlyPay ?? null,
    };
  }

  async assignCohortIfUnset(
    leadId: string,
    cohort: string,
  ): Promise<string | null> {
    const lead = this.leads.find((l) => l.id === leadId);
    if (!lead) return null;
    lead.cohort ??= cohort;
    return lead.cohort;
  }

  async mobileFor(leadId: string): Promise<string | null> {
    return this.leads.find((l) => l.id === leadId)?.mobile ?? null;
  }

  /**
   * The outstanding authorise code, deliberately OUTSIDE `Lead`: this is a
   * credential, not a captured fact about the subbie.
   */
  private readonly authorizeCodes = new Map<
    string,
    { hash: string | null; expiresAt: string | null; attempts: number }
  >();
  private readonly authorizeCodeSentAt = new Map<string, string>();

  async authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null> {
    const held = this.authorizeCodes.get(leadId);
    if (!held) return { hash: null, expiresAt: null, attempts: null };
    return held;
  }

  async saveAuthorizeCode(
    leadId: string,
    hash: string,
    expiresAt: string,
  ): Promise<boolean> {
    this.authorizeCodes.set(leadId, { hash, expiresAt, attempts: 0 });
    return true;
  }

  async countAuthorizeCodeAttempt(
    leadId: string,
    from: number,
  ): Promise<boolean> {
    const held = this.authorizeCodes.get(leadId);
    // Optimistic concurrency: only wins if the stored count still matches
    // what the caller read, matching the Supabase store's conditional update.
    if (!held || held.attempts !== from) return false;
    held.attempts = from + 1;
    return true;
  }

  async burnAuthorizeCode(leadId: string): Promise<void> {
    const held = this.authorizeCodes.get(leadId);
    if (held) held.hash = null;
  }

  async lastAuthorizeCodeSentAt(leadId: string): Promise<string | null> {
    return this.authorizeCodeSentAt.get(leadId) ?? null;
  }

  async recordAuthorizeCodeSent(leadId: string): Promise<void> {
    this.authorizeCodeSentAt.set(leadId, new Date().toISOString());
  }

  /** Test/dev helper — not part of the LeadStore interface. */
  all(): readonly (Lead & { id: string })[] {
    return this.leads;
  }
}

export const memoryLeadStore: LeadStore = new MemoryLeadStore();

/**
 * Supabase-backed store. Inserts into the `leads` table using the service-role
 * client (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseLeadStore implements LeadStore {
  constructor(private readonly client: SupabaseClient) {}

  async save(lead: Lead): Promise<SaveLeadResult> {
    if (!lead.consent) {
      return { ok: false, error: "Consent is required to capture a lead." };
    }

    const { data, error } = await this.client
      .from("leads")
      .insert({
        product: lead.product,
        source: lead.source,
        // Null for every web capture (this store's only caller) — the importer writes its
        // own rows directly. Listed explicitly because this insert names its columns.
        campaign: lead.campaign ?? null,
        name: lead.name,
        mobile: lead.mobile,
        email: lead.email,
        consent: lead.consent,
        consent_at: lead.consentAt,
        // Consent provenance — see the Lead interface. consent_method is NOT NULL in the
        // DB with a 'web_form' default, but it is written explicitly here so the row
        // never depends on a default to say how consent was obtained.
        consent_method: lead.consentMethod,
        consent_evidence_ref: lead.consentEvidenceRef ?? null,
        consent_statement_version: lead.consentStatementVersion ?? null,
        // WhatsApp permission state. NULL = never asked (every pre-existing row and every
        // import), true = agreed via the consent statement (every new web capture), false
        // = withdrawn. Listed explicitly with `?? null` because this insert names its
        // columns — an omitted key is silently dropped.
        whatsapp_opt_in: lead.whatsappOptIn ?? null,
        import_batch_id: lead.importBatchId ?? null,
        ref: lead.ref ?? null,
        session_id: lead.sessionId ?? null,
        self_described_trade: lead.selfDescribedTrade ?? null,
        // NOT NULL in the DB and required on `Lead` — no `?? null` fallback, because
        // there is no lead without a year to fall back for.
        tax_year: lead.taxYear,
        // Stated-vs-assumed provenance for tax_year (see Lead). `?? null` because this
        // insert names its columns — an omitted key is silently dropped, and NULL means
        // "predates this column", distinct from an explicit 'assumed'.
        tax_year_source: lead.taxYearSource ?? null,
        tax_region: lead.taxRegion ?? null,
        // Capture-only capital items (see Lead). Must be listed here explicitly —
        // this insert names its columns, so an omitted field is silently dropped.
        asset_purchases: lead.assetPurchases ?? null,
        asset_disposals: lead.assetDisposals ?? null,
        // Declared monthly pay, net of CIS (see Lead). `?? null` because this insert
        // names its columns: NULL means the capture surface never asked, which the
        // estimate page reads as "ask them" rather than as zero.
        declared_monthly_pay: lead.declaredMonthlyPay ?? null,
        waitlist_joined_at: lead.waitlistJoinedAt ?? null,
        waitlist_notice_version: lead.waitlistNoticeVersion ?? null,
        waitlist_discount_percent: lead.waitlistDiscountPercent ?? null,
        waitlist_invite_status: lead.waitlistInviteStatus ?? null,
        waitlist_estimate_inputs: lead.waitlistEstimateInputs ?? null,
        // Billing cohort. Null unless a caller deliberately set it, so a lead is not
        // chargeable by default — /api/leads never populates it from the body.
        cohort: lead.cohort ?? null,
      })
      .select("id")
      .single();

    if (error) {
      if (
        error.code === UNIQUE_VIOLATION &&
        `${error.message ?? ""} ${error.details ?? ""}`.includes(
          WAITLIST_EMAIL_INDEX,
        )
      ) {
        return { ok: false, duplicateWaitlistEmail: true };
      }
      // A repeat consent event, not a fault: the row is already there. Report it as
      // such, with the existing row's id, so the caller can recognise its own earlier
      // run instead of re-doing the work (and re-messaging the subbie). Deliberately
      // an INSERT that is allowed to fail rather than an upsert — an upsert would
      // succeed silently and destroy exactly this signal.
      if (isDuplicateEvidenceRef(error) && lead.consentEvidenceRef) {
        const existingId = await this.idForConsentEvidenceRef(
          lead.consentEvidenceRef,
        );
        return {
          ok: false,
          duplicateEvidenceRef: true,
          id: existingId ?? undefined,
          error: "This lead has already been captured.",
        };
      }
      console.error("[leads] supabase insert failed", error.message);
      return {
        ok: false,
        error: "Could not save your details. Please try again.",
      };
    }

    return { ok: true, id: String(data.id) };
  }

  /**
   * The id of the row already holding `consentEvidenceRef`, or null.
   *
   * Only ever called after the unique index has proved such a row exists, so a null
   * here means the re-read itself failed (a transient error, or the row was deleted
   * between the two statements). The caller must treat that as "duplicate, id unknown"
   * and still not send anything.
   */
  private async idForConsentEvidenceRef(ref: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("id")
      .eq("consent_evidence_ref", ref)
      .maybeSingle();

    if (error) {
      console.error("[leads] duplicate lookup failed", error.message);
      return null;
    }
    return data?.id ? String(data.id) : null;
  }

  /**
   * Read just the cohort. Selects that single column so a billing lookup cannot
   * accidentally pull a lead's PII into the charge path; a missing row returns null
   * rather than raising, because "unknown lead" and "no cohort" both mean the same
   * thing to the gate: not chargeable.
   */
  async cohortFor(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("cohort")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] cohort lookup failed", error.message);
      return null;
    }
    return (data?.cohort as string | null) ?? null;
  }

  /**
   * Read just the email. Selects that single column for the same reason as
   * `cohortFor`: the sign-in-link route has no use for a lead's name, mobile or
   * consent record, only the address `signInWithOtp` sends to. A missing row
   * returns null rather than raising — the caller treats an unknown lead
   * identically to a lead with no email on file, which is what keeps a bogus
   * upload token indistinguishable from a real one.
   */
  async emailFor(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("email")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] email lookup failed", error.message);
      return null;
    }
    return (data?.email as string | null) ?? null;
  }

  /**
   * The lead's name, for the journey header's greeting. A read failure returns
   * null and the header drops the greeting rather than greeting nobody.
   *
   * ⚠️ Never logged: unlike the email lookup above, which logs only the error
   * message, there is nothing here worth logging beyond the failure itself, and
   * a name in a Worker log is PII sitting outside every store we account for in
   * lib/privacy/erasure-map.ts.
   */
  async nameFor(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("name")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] name lookup failed", error.message);
      return null;
    }
    return (data?.name as string | null) ?? null;
  }

  /**
   * The lead's tax year. A read failure returns null, which the caller turns
   * into a refusal — never into an assumed year. See the interface: guessing
   * here would stamp the wrong year onto an append-only answer row and onto a
   * permanent method lock, invisibly.
   */
  async taxYearFor(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("tax_year")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] tax year lookup failed", error.message);
      return null;
    }
    return (data?.tax_year as string | null) ?? null;
  }

  /**
   * The lead's tax year AND region, for the routes that recompute a figure.
   *
   * Two columns only, and a read failure returns null so the caller refuses
   * rather than computing against a guessed year or rest-of-UK bands. Note the
   * failure and the unknown-lead case collapse into the same null on purpose:
   * the token branch of `POST /api/dashboard/authorize` turns both into the
   * same 404 an unknown token gets, which is what keeps the three
   * indistinguishable.
   */
  async taxContextFor(
    leadId: string,
  ): Promise<{ taxYear: string | null; taxRegion: TaxRegion | null } | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("tax_year, tax_region")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] tax context lookup failed", error.message);
      return null;
    }
    if (!data) return null;
    return {
      taxYear: (data.tax_year as string | null) ?? null,
      // Validated, never cast: the column is free-form text at the database
      // level, and an unrecognised value must read as "not captured" rather
      // than smuggle a bogus region past `isSupportedTaxRegion`.
      taxRegion: isTaxRegion(data.tax_region) ? data.tax_region : null,
    };
  }

  /**
   * Read half of the sign-in-link throttle. A query error returns null — "never
   * sent" — so a database blip permits the send rather than blocking it: the
   * project-wide GoTrue cap is still underneath, and silently refusing to mail a
   * subbie their way back in is the worse failure of the two.
   */
  async lastSignInLinkSentAt(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("last_sign_in_link_sent_at")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] sign-in link stamp lookup failed", error.message);
      return null;
    }
    return (data?.last_sign_in_link_sent_at as string | null) ?? null;
  }

  /**
   * Write half. Self-swallowing on purpose: the email has ALREADY been sent by the
   * time this runs, so throwing here would turn a delivered link into a 502 and
   * invite the subbie to press again. A lost stamp costs one extra permitted email.
   */
  async recordSignInLinkSent(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ last_sign_in_link_sent_at: new Date().toISOString() })
      .eq("id", leadId);

    if (error) {
      console.error("[leads] sign-in link stamp failed", error.message);
    }
  }

  /**
   * Read half of the return-link throttle. A query error returns null - "never sent" -
   * for the same reason as `lastSignInLinkSentAt`: a database blip must permit the
   * send, not block a returning subbie over a transient fault.
   */
  async lastReturnLinkSentAt(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("last_return_link_sent_at")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] return link stamp lookup failed", error.message);
      return null;
    }
    return (data?.last_return_link_sent_at as string | null) ?? null;
  }

  /**
   * Write half. Self-swallowing on purpose, same as `recordSignInLinkSent`: the link
   * has ALREADY been sent by the time this runs, so throwing here would turn a
   * delivered send into a failure response and invite a duplicate. A lost stamp costs
   * one extra permitted send.
   */
  async recordReturnLinkSent(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ last_return_link_sent_at: new Date().toISOString() })
      .eq("id", leadId);

    if (error) {
      console.error("[leads] return link stamp failed", error.message);
    }
  }

  async lastParseReadySentAt(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("last_parse_ready_sent_at")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] parse-ready stamp lookup failed", error.message);
      return null;
    }
    return (data?.last_parse_ready_sent_at as string | null) ?? null;
  }

  async recordParseReadySent(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ last_parse_ready_sent_at: new Date().toISOString() })
      .eq("id", leadId);

    if (error) console.error("[leads] parse-ready stamp failed", error.message);
  }

  /**
   * Find the most recent lead captured under `email`, case-insensitively. See the
   * interface doc comment for the full reasoning; this is the Supabase-backed half.
   *
   * `ilike` (not `eq`) case-folds the match — only the cohort importer lower-cases an
   * address on write, so `/api/leads` and the lead-form path leave stored casing
   * inconsistent by construction. `escapeForIlike` (imported from
   * lib/live-questions/adopt.ts, which uses the identical pair for the same reason in
   * `findAdoptableCases`) escapes `%`/`_` so a POSTed address containing either — both
   * valid in an RFC 5321 local part — cannot widen the match to someone else's leads,
   * and DROPS `*`, which PostgREST rewrites to `%` before Postgres ever sees the
   * pattern (so escaping it would not work). That strip matters most here of anywhere:
   * `looksLikeEmail` accepts `*`, this lookup is reachable by anyone who can POST an
   * email address, and an unescaped `*@*.*` resolves to the newest lead in the table.
   *
   * `order` + `limit(1)` make the result deterministic against the duplicates already
   * in live data from the imported cohorts: newest `created_at` wins.
   */
  async findLeadByEmail(email: string): Promise<{
    id: string;
    mobile: string | null;
    declaredMonthlyPay: number | null;
  } | null> {
    const normalized = email.trim();
    if (!normalized) return null;

    const { data, error } = await this.client
      .from("leads")
      .select("id, mobile, declared_monthly_pay")
      .ilike("email", escapeForIlike(normalized))
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      // A query error routes the caller to the insert branch rather than refusing
      // capture — see the interface doc comment. Only the message is logged, never a
      // row, which would carry a lead's email/mobile.
      console.error("[leads] email lookup failed", error.message);
      return null;
    }
    if (!data) return null;

    // `declared_monthly_pay` is deliberately left `unknown` rather than asserted to
    // `number | null`: it is a `numeric` column, which PostgREST hands back as a
    // string or a number depending on driver and precision. `parseDeclaredMonthlyPay`
    // (lib/estimate/store.ts, which owns this rule) settles it, because the caller
    // picks the estimate link over the upload link on `typeof === "number"` — so a
    // cast that happened to be wrong would send every returning subbie to the wrong
    // page, working perfectly and looking right.
    const row = data as {
      id: string;
      mobile: string | null;
      declared_monthly_pay: unknown;
    };
    return {
      id: String(row.id),
      mobile: row.mobile ?? null,
      declaredMonthlyPay: parseDeclaredMonthlyPay(row.declared_monthly_pay),
    };
  }

  async assignCohortIfUnset(
    leadId: string,
    cohort: string,
  ): Promise<string | null> {
    // `.is("cohort", null)` is the whole safety of this: the condition is evaluated
    // by Postgres, so a second concurrent request matches no rows and cannot
    // overwrite the first answer. A no-op update returns no row, so fall through to
    // reading whatever is actually stored.
    const { data, error } = await this.client
      .from("leads")
      .update({ cohort })
      .eq("id", leadId)
      .is("cohort", null)
      .select("cohort")
      .maybeSingle();

    if (error) {
      console.error("[leads] cohort assignment failed", error.message);
      return null;
    }
    if (data?.cohort) return data.cohort as string;

    // Nothing updated: either the lead already had a cohort, or it does not exist.
    return await this.cohortFor(leadId);
  }

  /**
   * Read just the mobile. Selects that single column for the same reason as
   * `emailFor`: a missing row returns null rather than raising.
   */
  async mobileFor(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("mobile")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] mobile lookup failed", error.message);
      return null;
    }
    return (data?.mobile as string | null) ?? null;
  }

  /**
   * Read the outstanding authorise code. A query error returns NULL, NOT AN
   * ALL-NULLS CODE — this is the credential-check read, so a failure must
   * make the caller refuse authorise, never wave one through. That is the
   * opposite direction from the throttle reads below, where failing open only
   * costs a duplicate text.
   */
  async authorizeCodeFor(leadId: string): Promise<StoredAuthorizeCode | null> {
    const { data, error } = await this.client
      .from("leads")
      .select(
        "authorize_code_hash, authorize_code_expires_at, authorize_code_attempts",
      )
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error("[leads] authorise code lookup failed", error.message);
      return null;
    }
    return {
      hash: (data?.authorize_code_hash as string | null) ?? null,
      expiresAt: (data?.authorize_code_expires_at as string | null) ?? null,
      attempts: (data?.authorize_code_attempts as number | null) ?? null,
    };
  }

  async saveAuthorizeCode(
    leadId: string,
    hash: string,
    expiresAt: string,
  ): Promise<boolean> {
    const { error } = await this.client
      .from("leads")
      .update({
        authorize_code_hash: hash,
        authorize_code_expires_at: expiresAt,
        authorize_code_attempts: 0,
      })
      .eq("id", leadId);
    if (error) {
      console.error("[leads] authorise code save failed", error.message);
      return false;
    }
    return true;
  }

  async countAuthorizeCodeAttempt(
    leadId: string,
    from: number,
  ): Promise<boolean> {
    // Optimistic concurrency: the second `.eq` on the counter's current value
    // makes the read-and-check atomic in Postgres, so a racing request that
    // read the same value updates zero rows instead of double-counting.
    const { data, error } = await this.client
      .from("leads")
      .update({ authorize_code_attempts: from + 1 })
      .eq("id", leadId)
      .eq("authorize_code_attempts", from)
      .select("id");
    if (error) {
      console.error("[leads] authorise attempt count failed", error.message);
      return false;
    }
    return (data?.length ?? 0) > 0;
  }

  async burnAuthorizeCode(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ authorize_code_hash: null })
      .eq("id", leadId);
    if (error)
      console.error("[leads] authorise code burn failed", error.message);
  }

  /**
   * Read half of the authorise-code send throttle. A query error returns
   * null — "never sent" — the same asymmetry as `lastSignInLinkSentAt` and
   * `lastReturnLinkSentAt`: a database blip must permit a resend, not block a
   * subbie waiting on their code. See the interface doc comment for why this
   * is the OPPOSITE posture from `authorizeCodeFor` above.
   */
  async lastAuthorizeCodeSentAt(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("last_authorize_code_sent_at")
      .eq("id", leadId)
      .maybeSingle();

    if (error) {
      console.error(
        "[leads] authorise code stamp lookup failed",
        error.message,
      );
      return null;
    }
    return (data?.last_authorize_code_sent_at as string | null) ?? null;
  }

  /**
   * Write half. Self-swallowing on purpose, same as `recordReturnLinkSent`:
   * the text has ALREADY been sent by the time this runs, so throwing here
   * would turn a delivered code into a failure response and invite a
   * duplicate send. A lost stamp costs one extra permitted send.
   */
  async recordAuthorizeCodeSent(leadId: string): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({ last_authorize_code_sent_at: new Date().toISOString() })
      .eq("id", leadId);
    if (error)
      console.error("[leads] authorise code stamp failed", error.message);
  }
}

/**
 * Return the active lead store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and
 * tests work with no database).
 */
export function getLeadStore(): LeadStore {
  const client = getServiceSupabase();
  return client ? new SupabaseLeadStore(client) : memoryLeadStore;
}
