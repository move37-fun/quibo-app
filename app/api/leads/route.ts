/**
 * POST /api/leads — capture a lead.
 *
 * Runs on the Cloudflare Worker (server). Validates the payload and writes via
 * the active LeadStore (Supabase when configured, in-memory otherwise). The
 * browser never holds a database key — see lib/supabase/server.ts.
 *
 * ONE LEAD PER EMAIL (Stage 2, 15 Sep 2026). A validated capture is now one of two
 * things, decided by whether the address is already on file:
 *   - never seen  → insert, provision the account and token, 201 `{ ok, id, account, token? }`
 *   - already held → no insert, no provision, text the existing journey link, 200
 *                    `{ ok: true, returning: true, maskedMobile }`
 * Before this, every submission inserted, so a subbie who came back through the
 * calculator ended up with a second lead row, a second upload token and a claim
 * split across two records that no staff view joins back together.
 */

import { NextResponse } from "next/server";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { isTaxRegion, isTaxYearOption } from "@/config/tax-rates";
import { estimateLinkFor } from "@/lib/estimate/link";
import {
  captureTradeName,
  captureTradeSchema,
} from "@/lib/leads/capture-trade";
import { looksLikeEmail } from "@/lib/leads/email";
import { parsedMonthlyPay } from "@/lib/leads/monthly-pay";
import { provisionCapturedLead } from "@/lib/leads/provision";
import { sendReturnLink } from "@/lib/leads/return-link";
import { getLeadStore, type Lead } from "@/lib/leads/store";
import { sendIntakeLink } from "@/lib/whatsapp/intake-send";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

// Optional money figure sent by the client as a parsed number (or omitted).
// Accepts a finite, non-negative number; anything else (string, NaN, negative,
// missing) becomes undefined. Used for the capture-only capital-item fields.
const asOptionalNumber = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  // Validate required fields.
  if (
    !isNonEmpty(body.product) ||
    !isNonEmpty(body.source) ||
    !isNonEmpty(body.name) ||
    !isNonEmpty(body.mobile) ||
    !isNonEmpty(body.email)
  ) {
    return NextResponse.json(
      { ok: false, error: "Please fill in your name, mobile and email." },
      { status: 400 },
    );
  }
  if (!looksLikeEmail(body.email)) {
    return NextResponse.json(
      { ok: false, error: "That email doesn't look right." },
      { status: 400 },
    );
  }
  if (body.consent !== true) {
    return NextResponse.json(
      { ok: false, error: "Please tick the box so we can get back to you." },
      { status: 400 },
    );
  }
  // Required trade choices are shared with the browser form.
  const capturedTrade = captureTradeSchema.safeParse(body);
  if (!capturedTrade.success)
    return NextResponse.json(
      { ok: false, error: capturedTrade.error.issues[0].message },
      { status: 400 },
    );

  // The tax year is mandatory and validated against the offered options.
  // Both halves matter: `leads.tax_year` is NOT NULL,
  // so a missing year would fail the insert as a 500 ("Could not save your details")
  // and lose the lead — a 400 here is the honest answer instead. And a year off
  // TAX_YEAR_OPTIONS is not harmless display metadata: the categorise route stamps it
  // onto every proposal as the year whose rules the claim runs under, and recompute
  // refuses a year it holds no signed-off figures for. The calculator always sends a
  // valid one (its selector is seeded with TAX_YEAR), so this rejects only a
  // hand-rolled request — the same reasoning as `taxRegion` below.
  if (!isTaxYearOption(body.taxYear)) {
    return NextResponse.json(
      { ok: false, error: "Please choose which tax year you're claiming for." },
      { status: 400 },
    );
  }

  // The monthly figure the calculator collected, so a later link chooser (Task 4)
  // has something to choose on. Parsed with the SAME helper the lead-form route
  // uses (lib/leads/monthly-pay.ts) so the two capture paths can't disagree about
  // what a valid figure is. Absent stays NULL (the calculator sends it on every
  // capture, but this endpoint has no other caller enforcing that); present but
  // unusable is refused rather than silently dropped, because a figure we drop
  // here is one the estimate page would have to ask for again.
  const monthlyPay = parsedMonthlyPay(body.monthlyPay);
  if (!monthlyPay.ok) {
    return NextResponse.json(
      { ok: false, error: monthlyPay.error },
      { status: 400 },
    );
  }

  // ONE LEAD PER EMAIL (Stage 2). Placed after validation and before the insert:
  // after, so a request that was never going to be captured cannot buy a database
  // read on this public, unauthenticated route; before, so a known address never
  // reaches `save` at all.
  //
  // `findLeadByEmail` returns null BOTH for an address never seen and for a query
  // error, deliberately (see its interface doc). That routes a transient read
  // failure to the insert branch, because a duplicate lead is recoverable by hand
  // and a refused capture is a lead the campaign paid for and lost.
  const existing = await getLeadStore().findLeadByEmail(body.email.trim());

  if (existing) {
    // NOT AN INSERT, AND NOT A PROVISION. `provisionCapturedLead` would mint a
    // second upload token on a lead that already has a live one, which is half the
    // duplication this stage exists to remove: a credential nobody asked for, that
    // revoking the first one does not close.
    //
    // ⛔ THE MOBILE COMES FROM `existing`, NEVER FROM `body.mobile`. This is the
    // single most dangerous line in the route. If a POSTed number could reach the
    // send, anyone could type a stranger's email address alongside their own phone
    // and have that stranger's journey link texted to them — and that link opens a
    // claim holding a UTR, an NI number, parsed bank statements and bank details.
    // The request supplies the address to look up and nothing else.
    const { maskedMobile } = await sendReturnLink({
      leadId: existing.id,
      mobile: existing.mobile,
      declaredMonthlyPay: existing.declaredMonthlyPay,
    });

    // THE BODY NEVER VARIES WITH WHETHER A MESSAGE WENT. `sendReturnLink` reports
    // `sent: false` for a lead with no mobile, an unset BASE_URL and a Twilio
    // failure, and that flag is deliberately not read here: a response that moved
    // with it would be an oracle for probing which addresses we hold, and the
    // throttle branch (which returns `sent: true` without sending) would read as a
    // different outcome from a fresh send. Same reasoning, and the same shape, as
    // the throttle branch of app/api/upload/sign-in-link/route.ts.
    //
    // NO `id` AND NO `token`. The token is the credential; it reaches the subbie by
    // SMS on a number we already hold, never in a body returned to whoever typed the
    // address. `maskedMobile` is the one new thing the client learns, and it is
    // `•••123` at most: enough for the right person to recognise their own phone.
    //
    // The 200-versus-201 asymmetry against the insert branch below is ACCEPTED and
    // recorded in the spec: deduplicating at all reveals whether an address is known
    // to Quibo, because one journey continues where the other begins. Do not try to
    // mask it, and do not widen it.
    return NextResponse.json(
      { ok: true, returning: true, maskedMobile },
      { status: 200 },
    );
  }

  const lead: Lead = {
    product: body.product.trim(),
    source: body.source.trim(),
    // `campaign` is deliberately NOT read from the body and NOT validated: this endpoint
    // is the web capture path, which has no campaign. Only the cohort importer sets it.
    // Threading it through from a request would let a caller fabricate attribution —
    // the same reason consentMethod below is hardcoded.
    name: body.name.trim(),
    mobile: body.mobile.trim(),
    email: body.email.trim(),
    consent: true,
    // Recorded server-side at request time — the moment we accept the consenting
    // submission (trustworthy, not dependent on the client clock).
    consentAt: new Date().toISOString(),
    // Provenance, both server-determined. `consentMethod` is HARDCODED and the request
    // body is never consulted for it: this endpoint is by definition the web capture
    // path, and letting a caller name its own consent method would let it assert that
    // consent came from a lead-ads form it never saw. Imported cohorts get
    // 'meta_lead_form' from scripts/import-lead-cohort.mjs, which is the only other
    // writer. The statement version comes from config for the same reason — the client
    // renders that wording, but it doesn't get to say which version it rendered.
    consentMethod: "web_form",
    consentStatementVersion: WEB_CONSENT_STATEMENT.version,
    // TRUE because the statement they just agreed to NAMES WhatsApp as one of the
    // channels we may use — see WEB_CONSENT_STATEMENT. Server-determined, like
    // consentMethod and consentStatementVersion: the client renders that wording but
    // does not get to say what it conveyed. `consent` is already required true above,
    // so reaching this line means they agreed.
    whatsappOptIn: true,
    ref: isNonEmpty(body.ref) ? body.ref.trim() : undefined,
    // Best-effort: links this lead to its anonymous calc_done events. Optional.
    sessionId: isNonEmpty(body.sessionId) ? body.sessionId.trim() : undefined,
    // The stated trade is capture metadata; the estimate retains its original product.
    selfDescribedTrade: captureTradeName(capturedTrade.data),
    // Tax year the subbie is claiming for. Already validated (and thereby narrowed)
    // above, so it needs no trim-or-undefined dance: an unrecognised value never
    // reaches here. Still never affects the estimate, which is always computed on the
    // signed-off 2025/26 rates.
    taxYear: body.taxYear,
    // ASSUMED, not stated — CHANGED 2026-09-03 when the calculator stopped asking.
    //
    // This used to say "stated", correctly, because the year came off a selector the
    // subbie used. That selector is gone (Rich, 2026-09-02: "just assume it's this
    // year"), so the value now always arrives as the container's default. Leaving
    // this as "stated" would have kept the insert working and the column green while
    // recording a claim about the subbie's own answer that nobody ever made — the
    // whole reason `tax_year_source` exists is to separate those two, and the
    // 'assumed' rows are partially indexed precisely so they can be found and
    // corrected later.
    //
    // Server-determined and NEVER read from the request body, like consent_method:
    // provenance a client can assert is not provenance.
    taxYearSource: "assumed",
    // Which income tax regime the estimate used. Validated against the offered
    // regions rather than trimmed-and-trusted like taxYear: an unrecognised value
    // here would be a claim about which band table produced the figure, so anything
    // off the list becomes undefined (→ null on save, i.e. "never asked").
    taxRegion: isTaxRegion(body.taxRegion) ? body.taxRegion : undefined,
    // Capture-only capital items — stored for the accountant, never used in the
    // estimate. Optional; absent/invalid values become undefined (→ null on save).
    assetPurchases: asOptionalNumber(body.assetPurchases),
    // The monthly figure the calculator collected (already validated above via
    // parsedMonthlyPay). Undefined (→ null on save) when the request sent none —
    // the estimate page reads that as "ask them", never as zero.
    declaredMonthlyPay: monthlyPay.value,
    // These optional advanced figures were previously lost after capture: the
    // analytics event is anonymous and cannot serve as this lead's answer record.
    cisDeducted: asOptionalNumber(body.cisDeducted),
    materials: asOptionalNumber(body.materials),
    expenses: asOptionalNumber(body.expenses),
  };

  const result = await getLeadStore().save(lead);

  // PROVISION ONLY WHAT WAS INSERTED, and only after the insert.
  //
  // Ordered after the save on purpose — the reverse of lib/lead-form/intake.ts,
  // which creates the account first and so leaves an `auth.users` row with no
  // `leads` row when the insert fails (the residue documented in
  // lib/privacy/erasure-map.ts, which matches on email and therefore cannot be
  // found from a lead that does not exist).
  //
  // `ok && id` is the whole condition: there is no duplicate branch to consider,
  // because `duplicateEvidenceRef` fires on `consentEvidenceRef`, which only the
  // lead-form and cohort-import writers set. Web capture's own deduplication now
  // happens EARLIER — the returning branch above returns before reaching here, so
  // everything that gets this far is a genuine insert, and provisioning per insert
  // still mints exactly one token per lead row, which is the invariant that keeps
  // staff revocation meaningful.
  //
  // NEVER FATAL: a saved lead is a 201 whatever this does. provisionCapturedLead
  // does not throw, and the catch is belt-and-braces on that promise rather than a
  // second error path.
  const provisioned =
    result.ok && result.id
      ? await provisionCapturedLead({
          leadId: result.id,
          email: lead.email,
          name: lead.name,
        }).catch(() => undefined)
      : undefined;

  // WHATSAPP THE JOURNEY LINK, ONCE, AS SOON AS WE HAVE A MOBILE (Gabriel, 22 Sep
  // 2026). Until now a web-captured subbie was shown their link on the done screen and
  // never sent one: closing the tab lost it, and the only way back was a staff-minted
  // link or the sign-in link they had to ask for.
  //
  // ⛔ THE SHARED SENDER, NEVER A LOCAL COPY. lib/whatsapp/intake-send.ts owns the
  // three consent gates (a template exists, the wording named the channel, they have
  // not withdrawn). Inlining them here is how one of the two doors quietly stops
  // honouring a STOP.
  //
  // `whatsappNamedInConsent: true` is the same fact `whatsappOptIn: true` above rests
  // on and is justified in the same place: WEB_CONSENT_STATEMENT names WhatsApp as one
  // of the channels, and `consent` is already required true to get here. It is passed
  // explicitly rather than defaulted so that changing that statement to drop the
  // channel is a visible edit at this line.
  //
  // ⚠️ NOT ON THE RETURNING BRANCH, which returned long before this line. A returning
  // subbie is re-texted their existing link over SMS by lib/leads/return-link.ts, on
  // its own ten-minute throttle; that channel choice is a deliberate product decision
  // recorded there, and the returning branch is explicitly not a conversion.
  //
  // NEVER FATAL, exactly like the provisioning above: `sendIntakeLink` never throws
  // and reports failure in its result, and the `.catch()` is belt-and-braces on the
  // promise. A saved lead is a 201 whatever Twilio does.
  if (provisioned?.token) {
    // The estimate page when they declared a figure, the upload page otherwise, and
    // both fall back to the upload link. Mirrors lib/lead-form/intake.ts's choice so
    // the two doors send people to the same kind of page; `estimateLinkFor` returns
    // null only when BASE_URL is unset, which the mint above would already have failed
    // on.
    const link =
      lead.declaredMonthlyPay !== undefined
        ? (estimateLinkFor(provisioned.token) ?? provisioned.link)
        : provisioned.link;

    if (link) {
      await sendIntakeLink({
        leadId: result.id as string,
        mobile: lead.mobile,
        name: lead.name,
        // "" means "declared nothing", which routes to the figure-free template.
        declaredMonthlyPay: String(lead.declaredMonthlyPay ?? ""),
        link,
        whatsappNamedInConsent: true,
        source: "web_capture",
      }).catch(() => undefined);
    }
  }

  // The token goes to the browser that just captured, so it can offer the upload
  // door immediately. It is the CREDENTIAL — it must never be logged from here.
  //
  // `account` GOES WITH IT, and discarding it was a real fault. Provisioning is
  // best-effort: provisionCapturedLead never throws and reports failure in its
  // result, so a GoTrue outage or rate-limit saves the lead, creates no
  // `auth.users` row, and still returns 201. The done screen promises "your
  // account is ready" off this flag, so a route that dropped it left that promise
  // on screen for a subbie who has no account — the same prohibition the retired
  // "THIS PATH HAS NO ACCOUNT YET" comment carried, pointing the other way.
  //
  // `?? false` is load-bearing rather than defensive: `provisioned` is undefined
  // both when the insert failed (never provisioned) and when the `.catch()` above
  // fired, and the screen has no third state for "unknown" — either we can name an
  // account or we cannot claim one.
  //
  // NOTE THE SHAPE CHANGE: because the field is unconditional, `account: false` now
  // rides on the 500 body too (`{ ok: false, error, account: false }`). Accurate — a
  // failed insert provisions nothing — and no client reads it there; spelled out
  // because the rest of this block frames `account` purely as the done screen's
  // flag, which would leave a reader thinking it appears only on a 201.
  return NextResponse.json(
    {
      ...result,
      account: provisioned?.account ?? false,
      ...(provisioned?.token ? { token: provisioned.token } : {}),
    },
    { status: result.ok ? 201 : 500 },
  );
}
