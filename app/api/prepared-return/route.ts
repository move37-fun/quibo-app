/**
 * POST /api/prepared-return — prepare a print-ready SA100 + SA103S from the subbie's
 * details + the figures already in their calculator state, and return the HTML they
 * print, sign and post themselves. Software-not-agent: we prepare, they file.
 *
 * TWO FIGURE SOURCES, one output. An AUTHORISED caller posts a proof of ownership and no
 * figures, and the money is then loaded SERVER-SIDE from the `return_authorizations`
 * snapshot they already authorised, so an evidence-backed box 20 reaches the form instead
 * of a self-reported one. See the note above the branch for why the body is ignored rather
 * than preferred in that mode.
 *
 * ⛔ THERE ARE TWO AUTHORISED DOORS SINCE 16 SEP 2026, and a token does NOT relax a single
 * refusal below it. The signed-in DASHBOARD offers `{ kind: "session", leadId }` (and still
 * the older `authorizedCase: { leadId }`, which means the same thing); the holder of an
 * upload link offers `{ kind: "token", token }` and never signs in at all. The full identity
 * validation, the £90k short-form ceiling, the net-loss refusal, the region gate, the
 * tax-year gate and the declaration gate all stand unchanged for both.
 *
 * The route also still accepts a self-supplied `figures` + `personal` body with neither a
 * session nor a token — call it the ANONYMOUS mode. That is not a leak: every field comes
 * from the caller and no server state is read on this path. But Stage 1 (14 Sep 2026)
 * deleted its only caller — the calculator no longer renders `PrepareReturnForm` at all —
 * so this mode is currently ORPHANED rather than live: nothing in the app posts a bare
 * `figures` body today. It is kept because a later stage is expected to build a new caller
 * on it; do not remove it, and do not read its continued presence as evidence of a live
 * calculator path.
 *
 * The token preflight stores the filled PDF privately for 30 days before payment.
 * Only an authorised, paid owner can download it. The dashboard and anonymous
 * paths remain stateless. Never log the PDF or its personal fields.
 *
 * Gated by PAPER_POST_FLOW_ENABLED: while the flag is false this endpoint responds 404, so
 * the whole flow is dark in production. The client guard is a courtesy; this route
 * re-validates everything and is authoritative — including the pre-submit DECLARATION: it
 * refuses to prepare a return unless every fixed statement (config/declaration.ts) is
 * confirmed for the current DECLARATION_VERSION. The confirmation is validated, not stored.
 *
 * IMPORTANT: never log the personal details or the figures.
 */

import { NextResponse } from "next/server";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import {
  SA103S_SHORT_FORM_TURNOVER_LIMIT,
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
} from "@/config/hmrc-boxes";
import {
  SA_PDF_TEMPLATE_VERSION,
  SA100_TR2_QUESTIONS,
  SA103S_PDF_LAYOUT_SIGNED_OFF,
} from "@/config/hmrc-pdf-layout";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { isSupportedTaxRegion, isTaxRegion } from "@/config/tax-rates";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { returnEntitlement } from "@/lib/billing/return-entitlement";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { isValidNino, isValidUtr } from "@/lib/cis-documents/validation";
import { calculationReportLines } from "@/lib/filing/calculation-report";
import { getFilingDraftStore } from "@/lib/filing/filing-draft-store";
import { parseFilingDraftValues } from "@/lib/filing/filing-draft-values";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { onlineHandoverFrom } from "@/lib/filing/online-handover";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import { getRefusalStore } from "@/lib/filing/refusal-store";
import { incompleteReturnReason } from "@/lib/filing/return-readiness";
import { fillPreparedReturnPdf } from "@/lib/filing/sa103s-pdf";
import {
  type FilingBankDetails,
  type FilingFigures,
  type FilingPersonalDetails,
  type FilingSupplementaryPages,
  type FilingTradingPeriod,
  prepareSa103sReturn,
  renderPreparedReturnHtml,
  unsupportedSupplementaryPageKeys,
  unsupportedSupplementaryPages,
  unsupportedSupplementaryPagesMessage,
} from "@/lib/filing/sa103s-return";
import { snapshotFromCaseFigure } from "@/lib/filing/snapshot-from-case-figure";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import {
  type AuthorizedFigures,
  getAuthorizationStore,
} from "@/lib/recompute/authorization-store";
import {
  type CaseFigureSubject,
  loadCaseFigure,
} from "@/lib/recompute/load-case-figure";
import {
  type CaseOwnership,
  parseCaseOwnership,
} from "@/lib/upload/case-ownership";

// Never prerender / cache — this reads request data and renders per request.
export const dynamic = "force-dynamic";

/** A trimmed non-empty string, or null if the input isn't a usable string. */
const asRequired = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
};

/** A finite, non-negative number (whole or fractional £), or null. */
const asMoney = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

/** Longest business description we'll draw into SA103S box 1 before it stops fitting. */
const MAX_BUSINESS_DESCRIPTION = 60;

/** Age bounds for a plausible CIS subcontractor's date of birth. */
const MIN_AGE_YEARS = 16;
const MAX_AGE_YEARS = 120;

/**
 * A REAL calendar date in ISO "YYYY-MM-DD", as `{ iso, at }` (the trimmed string plus its UTC
 * epoch ms), or null.
 *
 * The round-trip through Date.UTC is what rejects "2025-02-30" and "2025-13-01": the regex
 * alone would pass them, and JS would silently roll them over to a different, valid-looking
 * date that would then be printed onto the return. Shared by the date of birth and the two
 * trading dates so all three get the same rejection, not just the one that was written first.
 */
const asCalendarDate = (v: unknown): { iso: string; at: number } | null => {
  if (typeof v !== "string") return null;
  const iso = v.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  const at = Date.UTC(y, mo - 1, d);
  const date = new Date(at);
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  ) {
    return null; // rolled over — not a real date
  }
  return { iso, at };
};

/** A real calendar date that is also a plausible date of birth (see MIN/MAX_AGE_YEARS). */
const asDateOfBirth = (v: unknown): string | null => {
  const date = asCalendarDate(v);
  if (!date) return null;
  const ageMs = Date.now() - date.at;
  const year = 365.25 * 24 * 60 * 60 * 1000;
  if (ageMs < MIN_AGE_YEARS * year || ageMs > MAX_AGE_YEARS * year) return null;
  return date.iso;
};

/**
 * A real calendar date that falls inside the tax year the form covers — used for SA103S box 5
 * (business started) and box 6 (final date of trading). Both questions are ABOUT that year
 * ("start after 5 April 2025", "cease before 6 April 2026"), so a date outside it cannot be a
 * true answer, and the bounds come from the form's own printed wording rather than a literal.
 * ISO dates compare correctly as strings, so no further parsing is needed.
 */
const asTradingDate = (v: unknown): string | null => {
  const date = asCalendarDate(v);
  if (!date) return null;
  return date.iso >= SA103S_TAX_YEAR_START && date.iso <= SA103S_TAX_YEAR_END
    ? date.iso
    : null;
};

/** Strictly `true` or `false` — never a truthy string, so an unanswered question can't pass. */
const asBoolean = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;

/**
 * Exactly `length` digits after stripping the spaces and dashes people type into sort codes,
 * returned as a STRING so leading zeros survive. Null if it isn't that.
 */
const asDigits = (v: unknown, length: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\s-]/g, "");
  return new RegExp(`^\\d{${length}}$`).test(t) ? t : null;
};

/**
 * Normalise a tax year for comparison: the calculator's Select produces "2025/26" while the
 * form-year constants use "2025-26". Same year, two notations.
 */
const normalizeTaxYear = (value: string): string =>
  value.trim().replace(/\//g, "-");

export async function POST(request: Request) {
  // Flag guard FIRST: while the paper-post flow is off, the endpoint doesn't exist.
  if (!PAPER_POST_FLOW_ENABLED) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }
  const format = new URL(request.url).searchParams.get("format");
  const draftValues =
    body.draftValues === undefined
      ? null
      : parseFilingDraftValues(body.draftValues);
  if (body.draftValues !== undefined && !draftValues) {
    return NextResponse.json(
      { ok: false, error: "Invalid filing details." },
      { status: 400 },
    );
  }

  // WHERE THE MONEY COMES FROM. Two mutually exclusive sources, and the
  // difference is the whole point of this branch:
  //
  //   - the ANONYMOUS mode posts `figures` directly — the caller's own assertion,
  //     with no session and no token. This was the calculator's mode until Stage
  //     1 (14 Sep 2026) deleted the calculator step that posted it; nothing in
  //     the app calls it today, but a later stage is expected to.
  //   - an AUTHORISED mode posts a PROOF OF OWNERSHIP and no figures — the
  //     evidence-backed total that categorisation, the live questions and
  //     recompute produced from real bank statements, which the customer has
  //     already authorised. Two proofs reach it since 16 Sep 2026: the signed-in
  //     dashboard's, and the upload link holder's. They differ ONLY in which
  //     lead they resolve to; the snapshot read, the 409 and every refusal below
  //     are shared, so the two doors cannot drift about what may be filed.
  //
  // In the authorised mode any `figures` in the body are IGNORED, not preferred.
  // Preferring would still let a tampered payload win, and the reason this path
  // exists is that the money is NOT client-supplied. The tax year and region
  // come from the same row for the same reason: read separately they could
  // disagree with the figures they were computed against.
  // WHICH PROOF, IF ANY, THE CALLER OFFERED — read in a fixed precedence and
  // ADDITIVELY, because two client generations are in flight at once:
  //
  //   1. `ownership`, the shared `CaseOwnership` discriminant every other
  //      token-capable route takes. It is the only form that can carry the
  //      TOKEN proof, which is what the tokenised journey's close uses.
  //   2. `authorizedCase: { leadId }`, what `PrepareReturnForm` sends today on
  //      the live dashboard. Read as a SESSION claim, which is exactly what it
  //      has always meant.
  //   3. `authorisedCase`, the pre-rename British spelling — COMPATIBILITY
  //      SHIM for a tab loaded before the client's spelling changed. This route
  //      reading only the newer keys would silently drop that tab onto the
  //      anonymous branch mid-flow and prepare from the body's own figures.
  //
  // ⛔ ALL THREE MUST KEEP WORKING. Requiring `ownership` here would break the
  // live paper-post dashboard in the window between this change and the client
  // that sends the new key.
  const rawAuthorized = body.authorizedCase ?? body.authorisedCase;
  const legacyLeadId =
    typeof rawAuthorized === "object" && rawAuthorized !== null
      ? asRequired((rawAuthorized as Record<string, unknown>).leadId)
      : null;
  const ownership: CaseOwnership | null =
    parseCaseOwnership(body.ownership) ??
    (legacyLeadId ? { kind: "session", leadId: legacyLeadId } : null);

  /** The lead a verified proof resolved to, or null in the anonymous mode. */
  let authorizedLeadId: string | null = null;
  let authorized: AuthorizedFigures | null = null;
  let hadAuthorizationBeforePreflight = false;
  let preflightSubject: CaseFigureSubject | null = null;
  if (ownership) {
    /** Narrowed to a real lead by every branch of the exhaustive switch below. */
    let resolvedLeadId: string;
    switch (ownership.kind) {
      case "session": {
        // The lead id is client-controlled, so it is checked against THIS
        // session's own lookup rather than trusted — the same discipline as
        // /dashboard's `?case=` re-check. findAdoptableCases has no session of
        // its own and trusts its caller to have verified the address, which
        // the customer API gate has. 404 on a case they don't own,
        // so the response does not confirm that the lead exists.
        const gate = await requireCustomerApiSession();
        if (gate.status === "mfa-required") return gate.response;
        const profile = gate.status === "ok" ? gate.profile : null;
        const cases = profile?.email
          ? await findAdoptableCases(profile.email)
          : [];
        const matched = cases.find((c) => c.leadId === ownership.leadId);
        if (!matched || !profile) {
          return NextResponse.json(
            { ok: false, error: "Not found." },
            { status: 404 },
          );
        }
        resolvedLeadId = ownership.leadId;
        preflightSubject = {
          kind: "profile",
          leadId: ownership.leadId,
          profileId: profile.id,
          taxYear: matched.taxYear,
          taxRegion: matched.taxRegion,
        };
        break;
      }
      case "token": {
        // ⛔ THE JOURNEY FLAG GATES THIS BRANCH, AND ONLY THIS BRANCH (16 Sep
        // 2026). The route's own `PAPER_POST_FLOW_ENABLED` guard at the top is
        // shared with the dashboard and with the anonymous mode, and it is TRUE
        // in production. The only screen that offers a token holder this route is
        // `/upload/<token>/return`, which also needs `TOKEN_JOURNEY_STEPPED` —
        // deliberately absent from production's `wrangler.jsonc`. So without this
        // check the page was dark in production while this branch stayed live,
        // and a holder of ANY production upload link could take the clean,
        // unstamped 11-page pack with no page and no sign-in. Before Stage 4
        // there was no token branch, so the reachability was new.
        //
        // ⛔ BEFORE THE TOKEN IS READ, and answering EXACTLY as an unknown token
        // does, so the gate cannot become an oracle for which tokens are real.
        //
        // ⛔ THE SESSION BRANCH IS DELIBERATELY UNTOUCHED: the live paper-post
        // dashboard must keep working in production exactly as it does today.
        if (!TOKEN_JOURNEY_STEPPED) {
          return NextResponse.json(
            { ok: false, error: "Not found." },
            { status: 404 },
          );
        }

        // ⛔ THE LEAD COMES FROM THE TOKEN AND FROM NOWHERE ELSE.
        // `TokenCaseOwnership` carries no lead id by construction, so there is
        // nothing here for a caller to assert — the same rule the authorise,
        // preview and declaration routes state on their own token branches.
        const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
          ownership.token,
        );
        if (!resolved) {
          // Unknown, expired and revoked all land here, indistinguishable, and
          // on the SAME refusal a session caller gets for a case they do not
          // own: `findLeadForUnexpiredToken` already collapses the three into
          // one null and this keeps that property.
          return NextResponse.json(
            { ok: false, error: "Not found." },
            { status: 404 },
          );
        }
        resolvedLeadId = resolved;
        preflightSubject = { kind: "lead", leadId: resolved };
        break;
      }
    }
    authorizedLeadId = resolvedLeadId;

    // ⛔ ONE SNAPSHOT READ FOR BOTH PROOFS, deliberately below the switch. The
    // 409 is the same refusal, with the same wording, whichever door the caller
    // came through — a token does not relax it, and the two cannot drift.
    //
    // REFUSE rather than fall back to the body. A missing snapshot is also what
    // a store outage looks like, and quietly preparing the return from
    // whatever the browser sent would defeat the guarantee in one line.
    if (format === "preflight") {
      // Both close routes ask for all filing details before taking a fee. The
      // figure is computed from the live case before authorisation, or from
      // the immutable authorisation on a paid/failed-payment retry.
      const authorizationStatus =
        await getAuthorizationStore().authorizationStatus(authorizedLeadId);
      if (authorizationStatus === "unavailable") {
        return NextResponse.json(
          { ok: false, error: "Please try again shortly." },
          { status: 503 },
        );
      }
      authorized =
        authorizationStatus === "present"
          ? await getAuthorizationStore().latestForLead(authorizedLeadId)
          : null;
      if (authorizationStatus === "present" && !authorized) {
        return NextResponse.json(
          { ok: false, error: "Please try again shortly." },
          { status: 503 },
        );
      }
      hadAuthorizationBeforePreflight = authorizationStatus === "present";
      if (authorizationStatus === "absent") {
        if (!preflightSubject)
          throw new Error("Missing verified preflight subject");
        const loaded = await loadCaseFigure(preflightSubject);
        if (loaded.kind !== "figure" || loaded.figure.kind !== "ready") {
          return NextResponse.json(
            {
              ok: false,
              error:
                "Complete your questions and document review before continuing.",
            },
            { status: 409 },
          );
        }
        const omitted = incompleteReturnReason(loaded.figure.result);
        if (omitted) {
          return NextResponse.json(
            {
              ok: false,
              error:
                "Some claim details are unresolved. Please review your answers before payment.",
              code: omitted,
            },
            { status: 409 },
          );
        }
        authorized = snapshotFromCaseFigure(loaded);
      }
    } else {
      authorized =
        await getAuthorizationStore().latestForLead(authorizedLeadId);
    }
    if (!authorized) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "We can't find a figure you've authorised for this case. Please authorise your figure first.",
        },
        { status: 409 },
      );
    }
    const entitlement =
      format === "preflight"
        ? { kind: "ready" }
        : await returnEntitlement(authorizedLeadId);
    if (entitlement.kind !== "ready") {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Payment must be confirmed before your completed return is available.",
          code: entitlement.kind,
        },
        { status: 409 },
      );
    }
    // A paid token holder receives the exact PDF prepared before the charge.
    // The fallback below still lets an older paid case regenerate after the
    // 30-day private-storage retention window by re-entering filing details.
    if (format === "pdf") {
      const digest = await preparedArtifactDigest(authorized);
      const artifactId =
        await getAuthorizationStore().latestPreparedArtifactId(
          authorizedLeadId,
        );
      if (artifactId === "unavailable") {
        return NextResponse.json(
          { ok: false, error: "Please try again shortly." },
          { status: 503 },
        );
      }
      const store = getPreparedArtifactStore();
      const artifact =
        (artifactId
          ? await store.readyById(artifactId, authorizedLeadId, digest)
          : null) ??
        (await store.latestReady(
          authorizedLeadId,
          digest,
          artifactId ?? undefined,
        ));
      if (artifact) {
        return new Response(new Uint8Array(artifact.bytes), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "cache-control": "private, no-store",
            "content-disposition":
              'attachment; filename="prepared-tax-return.pdf"',
          },
        });
      }
    }
  }

  // Which lead a REFUSAL is attributed to, if any. Prefers the authorised case,
  // whose ownership this request has already verified; otherwise it takes the
  // ANONYMOUS mode's own `leadId`, which is unverified. ⚠️ THAT LATITUDE IS NOW
  // TAKEN NOWHERE ELSE: /api/return-declaration used to read the same field the
  // same way and stopped on 16 Sep 2026, because what it did with it was write a
  // legal attestation. This is the only remaining unverified read of `leadId`.
  //
  // Unverified is acceptable HERE and nowhere else on this route: the only
  // thing it can affect is which lead one of our own build-priority rows is
  // filed against. It reaches no figure, no document and no customer-facing
  // response. Null is an ordinary outcome, not a fault — a caller on the
  // anonymous path (there is none today; see the header comment) need not
  // have captured a lead at all.
  const refusalLeadId = authorizedLeadId ?? asRequired(body.leadId);

  const rawPersonal = body.personal;
  const rawFigures = body.figures;
  if (
    typeof rawPersonal !== "object" ||
    rawPersonal === null ||
    // Figures are required ONLY in the anonymous mode — the dashboard has none
    // to send, which is the point.
    (authorized === null &&
      (typeof rawFigures !== "object" || rawFigures === null))
  ) {
    return NextResponse.json(
      { ok: false, error: "Missing your details or figures." },
      { status: 400 },
    );
  }

  const p = rawPersonal as Record<string, unknown>;
  const rawAddress = p.address;
  const addr = (
    typeof rawAddress === "object" && rawAddress !== null ? rawAddress : {}
  ) as Record<string, unknown>;

  // Personal details — re-validated server-side using the SAME UTR/NI rules as the CIS
  // upload flow (lib/cis-documents/validation) so client and server can't drift.
  const fullName = asRequired(p.fullName);
  const utr = asRequired(p.utr);
  const nino = asRequired(p.nino);
  const line1 = asRequired(addr.line1);
  const town = asRequired(addr.town);
  const postcode = asRequired(addr.postcode);
  const businessPostcode = asRequired(p.businessPostcode);
  // In authorised mode the year comes from the SNAPSHOT, not the browser: it is
  // an input to the figures, and a year read separately could disagree with the
  // table they were computed on. Every existing year refusal below still runs
  // against it — a snapshot from a year we no longer hold a form for must be
  // rejected exactly like a hand-posted one.
  const taxYear = authorized ? authorized.taxYear : asRequired(p.taxYear);
  // Which income tax bands the SA110 figures are computed against. Anything that
  // isn't a region we offer is REJECTED below rather than defaulted: silently
  // falling back to rest-of-UK would print understated tax for a Scottish subbie on
  // a return they sign and post, which is the same class of failure as the
  // wrong-tax-year trap this route already guards.
  // Same substitution as the tax year, and re-narrowed through `isTaxRegion`
  // rather than trusted: the store widens the stored text to `TaxRegion` on the
  // way out without checking it, so an old row holding a region we have since
  // stopped recognising must fail the gate below, not slip past it.
  const regionSource = authorized ? authorized.taxRegion : p.region;
  const region = isTaxRegion(regionSource) ? regionSource : null;
  const dateOfBirth = asDateOfBirth(p.dateOfBirth);
  const businessDescription = asRequired(p.businessDescription);
  // line2 is optional — keep it only when it's a usable string.
  const line2 = asRequired(addr.line2) ?? undefined;

  if (!fullName) {
    return NextResponse.json(
      { ok: false, error: "Please enter your full name." },
      { status: 400 },
    );
  }
  if (!utr || !isValidUtr(utr)) {
    return NextResponse.json(
      {
        ok: false,
        error: "That UTR doesn't look right. It should be 10 digits.",
      },
      { status: 400 },
    );
  }
  if (!nino || !isValidNino(nino)) {
    return NextResponse.json(
      {
        ok: false,
        error: "That National Insurance number doesn't look right.",
      },
      { status: 400 },
    );
  }
  if (!line1 || !town || !postcode) {
    return NextResponse.json(
      {
        ok: false,
        error: "Please enter your address (street, town and postcode).",
      },
      { status: 400 },
    );
  }
  // SA103S box 2, its own question rather than a copy of the correspondence postcode — Aaron
  // asked for it as one, and a subbie's business address need not be their home.
  if (!businessPostcode) {
    return NextResponse.json(
      {
        ok: false,
        error: "Please enter the postcode of your business address.",
      },
      { status: 400 },
    );
  }
  if (!taxYear) {
    return NextResponse.json(
      { ok: false, error: "Please choose a tax year." },
      { status: 400 },
    );
  }
  // FAIL CLOSED on the region too, for the same reason as the tax year below: the
  // SA110 income tax figures depend on it, and a missing value must not quietly
  // become rest-of-UK on a return the subbie signs.
  if (!region) {
    return NextResponse.json(
      { ok: false, error: "Please tell us where your main home is." },
      { status: 400 },
    );
  }
  // FAIL CLOSED on a region we hold no signed-off band table for. This is the sharper
  // half of the same decision the calculator's region gate enforces, and the one where
  // being wrong is not recoverable: the calculator would only show a generous estimate,
  // whereas this route hands back a PRINT-READY RETURN the subbie signs and posts to
  // HMRC. Without this check `region: "scotland"` computes SA110 income tax off the rUK
  // table (incomeTaxBandsFor degrades to it when the gate is shut), so the figures look
  // internally consistent, reconcile against every other box, and are simply wrong.
  //
  // Derived from the SAME predicate as the calculator gate, so the two cannot disagree
  // and re-opening Scotland re-opens both at once. See isSupportedTaxRegion.
  if (!isSupportedTaxRegion(region)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "We can only prepare a return for England, Wales and Northern Ireland right now.",
      },
      { status: 400 },
    );
  }
  // FAIL CLOSED on the form year. We hold exactly ONE year of templates + one signed-off box
  // map (SA_PDF_TEMPLATE_VERSION / SA103S_FORM_VERSION), so any other year would print this
  // year's figures onto this year's form while the subbie believes they're filing for another.
  // A blocked download is recoverable; a wrong-year return posted to HMRC is not.
  if (normalizeTaxYear(taxYear) !== SA_PDF_TEMPLATE_VERSION) {
    return NextResponse.json(
      {
        ok: false,
        error: `We can only prepare a return for the ${SA_PDF_TEMPLATE_VERSION.replace("-", "/")} tax year right now.`,
      },
      { status: 400 },
    );
  }
  if (!dateOfBirth) {
    return NextResponse.json(
      { ok: false, error: "Please enter your date of birth." },
      { status: 400 },
    );
  }
  if (
    !businessDescription ||
    businessDescription.length > MAX_BUSINESS_DESCRIPTION
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: `Please describe your trade in ${MAX_BUSINESS_DESCRIPTION} characters or fewer.`,
      },
      { status: 400 },
    );
  }

  // SA103S boxes 5Q/6Q — REQUIRED, both of them. The form prints "you must put 'X' in one box"
  // against each, so an unanswered question yields an incomplete return; and defaulting to No
  // would assert on a signed return that the subbie traded the whole year when they may not
  // have. Strict booleans only, so a missing key or a truthy string can't sneak through as Yes.
  const rawTrading = p.trading;
  const t = (
    typeof rawTrading === "object" && rawTrading !== null ? rawTrading : {}
  ) as Record<string, unknown>;
  const startedInYear = asBoolean(t.startedInYear);
  const ceasedInYear = asBoolean(t.ceasedInYear);
  if (startedInYear === null || ceasedInYear === null) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Please answer both questions about when your business traded: the form needs an answer to each.",
      },
      { status: 400 },
    );
  }
  // A "Yes" carries a date (box 5 / box 6); the date must fall inside the tax year, or it can't
  // be a true answer to a question about that year. A date sent alongside a "No" is discarded
  // rather than drawn — the boxes only apply to the Yes branch.
  const startDate = startedInYear ? asTradingDate(t.startDate) : undefined;
  const ceaseDate = ceasedInYear ? asTradingDate(t.ceaseDate) : undefined;
  const taxYearLabel = `${SA103S_TAX_YEAR_START} to ${SA103S_TAX_YEAR_END}`;
  if (startedInYear && !startDate) {
    return NextResponse.json(
      {
        ok: false,
        error: `Please give the date your business started: it must fall between ${taxYearLabel}.`,
      },
      { status: 400 },
    );
  }
  if (ceasedInYear && !ceaseDate) {
    return NextResponse.json(
      {
        ok: false,
        error: `Please give your final date of trading: it must fall between ${taxYearLabel}.`,
      },
      { status: 400 },
    );
  }
  // Started AND ceased in the same year is legitimate, but only in that order. ISO dates
  // compare correctly as strings.
  if (startDate && ceaseDate && ceaseDate < startDate) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Your final date of trading is before the date your business started. Please check both dates.",
      },
      { status: 400 },
    );
  }
  const trading: FilingTradingPeriod = {
    startedInYear,
    ceasedInYear,
    // Keys stay ABSENT rather than undefined-valued when there is no date, so the filler's
    // "draw only when present" check reads the same on the wire and in memory.
    ...(startDate ? { startDate } : {}),
    ...(ceaseDate ? { ceaseDate } : {}),
  };

  // The nine TR2 questions — ALL required, strict booleans, and this route is where a "Yes"
  // stops the return. Aaron, 6 Aug 2026, overruling the blanket "No" that shipped in PR #213:
  // "We need to ask the client and anything other than a no at this stage we cannot proceed.
  // (We can add these later)." Authoritative HERE rather than only in the client, matching the
  // declaration and wrong-tax-year gates: a request that skips the form must not get a return
  // the form would have refused to ask for.
  const rawSupplementary = p.supplementaryPages;
  const s = (
    typeof rawSupplementary === "object" && rawSupplementary !== null
      ? rawSupplementary
      : {}
  ) as Record<string, unknown>;
  const answers: Partial<FilingSupplementaryPages> = {};
  for (const { key } of SA100_TR2_QUESTIONS) {
    const answer = asBoolean(s[key]);
    // An UNANSWERED question is not a "No" — the 5Q/6Q lesson. Falling through to falsy here
    // would silently reinstate the blanket answer this whole change removes.
    if (answer === null) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Please answer all nine questions on page TR 2: the form needs an answer to each.",
        },
        { status: 400 },
      );
    }
    answers[key] = answer;
  }
  const supplementaryPages = answers as FilingSupplementaryPages;

  // REFUSE, rather than warn and continue. A "Yes" to anything but Self-employment means HMRC
  // expects supplementary pages this flow does not generate, so the pack would be incomplete
  // however loudly we flagged it — and the subbie would only find out when HMRC queried the
  // return months later. The message NAMES the blocking questions and gives an ops route,
  // because this is a dead end for a real person who still has a return to file: a bare
  // "we can't do that" invites them to go back and change answers until the software relents.
  const unsupported = unsupportedSupplementaryPages(supplementaryPages);
  if (unsupported.length > 0) {
    // RECORD the refusal before answering. Until this existed a refusal left no
    // trace at all: we did not know it had happened, let alone which question
    // caused it. Aaron's use for that (2026-08-10) is the count by blocking
    // question — the signal for which return segment is worth building next.
    //
    // AWAITED but never load-bearing: the store swallows its own errors and the
    // response below is identical either way. The refusal is already correct
    // and decided, so a failure to write our own analytics must not turn a
    // clear 400 into a 500 for someone who cannot use this flow anyway.
    //
    // The keys come from the same filter as the labels above, so what we count
    // can never disagree with what the customer was told blocked them.
    await getRefusalStore().recordRefusal({
      leadId: refusalLeadId,
      taxYear,
      blockedKeys: unsupportedSupplementaryPageKeys(supplementaryPages),
    });

    return NextResponse.json(
      {
        ok: false,
        error: unsupportedSupplementaryPagesMessage(unsupported),
      },
      { status: 400 },
    );
  }

  // Repayment details (SA100 boxes 4–7) are OPTIONAL: an absent or entirely blank block means
  // "don't fill those boxes" and HMRC repays another way. But a PARTIAL block is rejected —
  // half a sort code on a posted return is worse than none, and the filler's contract is that
  // if bankDetails exists, all four values are present.
  const rawBank = p.bankDetails;
  const b = (
    typeof rawBank === "object" && rawBank !== null ? rawBank : {}
  ) as Record<string, unknown>;
  const bankGiven = [b.bankName, b.accountHolder, b.sortCode, b.accountNumber]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .some((v) => v.length > 0);
  let bankDetails: FilingBankDetails | undefined;
  if (bankGiven) {
    const bankName = asRequired(b.bankName);
    const accountHolder = asRequired(b.accountHolder);
    const sortCode = asDigits(b.sortCode, 6);
    const accountNumber = asDigits(b.accountNumber, 8);
    if (!bankName || !accountHolder || !sortCode || !accountNumber) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Please complete all your bank details (bank name, account holder, 6-digit sort code and 8-digit account number), or leave them all blank.",
        },
        { status: 400 },
      );
    }
    bankDetails = { bankName, accountHolder, sortCode, accountNumber };
  }

  // Figures. In ANONYMOUS mode they are client-supplied (the estimate is computed
  // client-side, like the box guide), so we don't recompute them here, but we DO
  // re-validate their shape/bounds and never trust the payload blindly. In AUTHORISED
  // mode they come from the snapshot the customer signed off and the body is not read
  // at all — see the note on `authorizedCase` above.
  //
  // The snapshot's boxes are already whole pounds, which is the same unit
  // `FilingFigures` wants, so nothing is re-rounded on the way through.
  const f = (rawFigures ?? {}) as Record<string, unknown>;
  const turnover = authorized ? authorized.box9 : asMoney(f.turnover);
  const totalAllowableExpenses = authorized
    ? authorized.box20
    : asMoney(f.totalAllowableExpenses);
  const cisDeducted = authorized ? authorized.box38 : asMoney(f.cisDeducted);
  if (
    turnover === null ||
    totalAllowableExpenses === null ||
    cisDeducted === null
  ) {
    return NextResponse.json(
      { ok: false, error: "Your figures look incomplete. Please try again." },
      { status: 400 },
    );
  }
  // FAIL CLOSED above the short form's own turnover ceiling. SA103S is the SHORT
  // self-employment page: its printed headings say "if your annual business turnover was below
  // £90,000", and HMRC sized box 9's comb to suit (5 whole-pound cells). Above that a subbie
  // needs SA103F (full), which this flow does not generate — so preparing a short-form return
  // would hand them the WRONG FORM, filled in convincingly. The calculator already gates at
  // this figure, so this is the server-side backstop for a direct request.
  if (turnover >= SA103S_SHORT_FORM_TURNOVER_LIMIT) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Your turnover is £90,000 or more, so you need the full self-employment pages (SA103F) rather than the short ones we prepare. Please speak to an accountant.",
      },
      { status: 400 },
    );
  }
  // FAIL CLOSED on a net loss. `computeSa103sBoxes` derives box 21 as box 9 − box 20 with no
  // clamp, so expenses above turnover produce a NEGATIVE net profit — and a negative number
  // has a "-" that would be drawn into a whole-pound comb cell as if it were a digit. A loss
  // belongs in SA103S box 22, which this simplified flow does not model at all, so refuse
  // rather than print a nonsense figure in the profit box.
  const otherBusinessIncome = authorized ? authorized.box10 : 0;
  if (totalAllowableExpenses > turnover + otherBusinessIncome) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Your expenses are higher than your income, which means a loss. We can't prepare that return automatically. Please speak to an accountant.",
      },
      { status: 400 },
    );
  }

  // Declaration gate — the subbie must confirm every fixed statement before we prepare the
  // return (Aaron's requirement). This route is the AUTHORITATIVE gate, exactly like the
  // UTR/NI/figures checks above: it re-validates the confirmations carried in this request
  // and refuses to prepare anything (pdf OR html) unless they all pass. The confirmation is
  // NOT persisted here; DeclarationGate records its own evidence
  // via /api/return-declaration. Mirrors the loop in app/api/return-declaration/route.ts.
  const rawDeclaration = body.declaration;
  if (typeof rawDeclaration !== "object" || rawDeclaration === null) {
    return NextResponse.json(
      {
        ok: false,
        error: "Please confirm the declaration before we prepare your return.",
      },
      { status: 400 },
    );
  }
  const d = rawDeclaration as Record<string, unknown>;
  // Version must match the wording actually shown — a stale client can't slip an old
  // declaration past the current copy.
  if (d.declarationVersion !== DECLARATION_VERSION) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "This declaration is out of date. Please reload the page and try again.",
      },
      { status: 400 },
    );
  }
  const rawConfirmations = d.confirmations;
  const confirmations = (
    typeof rawConfirmations === "object" && rawConfirmations !== null
      ? rawConfirmations
      : {}
  ) as Record<string, unknown>;
  // Every statement must be exactly `true` — no partial/omitted confirmation (Aaron).
  for (const id of DECLARATION_STATEMENT_IDS) {
    if (confirmations[id] !== true) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Please confirm every statement in the declaration to continue.",
        },
        { status: 400 },
      );
    }
  }

  const personal: FilingPersonalDetails = {
    // The customer-facing flow always PRINTS: it has just validated a real UTR and NI number,
    // so there is nothing to leave blank. The handwritten route is an ops path for a subbie who
    // has not given their identifiers, and is not reachable from this endpoint.
    identifiers: "printed",
    fullName,
    utr,
    nino,
    dateOfBirth,
    address: { line1, line2, town, postcode },
    businessPostcode,
    businessDescription,
    taxYear,
    region,
    trading,
    supplementaryPages,
    // Omit the key entirely when not given, so the filler leaves boxes 4–7 untouched.
    ...(bankDetails ? { bankDetails } : {}),
  };
  // Capital allowances come ONLY from an authorised snapshot. The calculator
  // path has no vehicle, method or acquisition, so it can never produce one —
  // and accepting a client-supplied figure here would put an unaudited
  // deduction on a return the subbie signs. `?? 0` is safe ONLY here: it is
  // the point where `computeSa103sBoxes` needs a number, not a place that
  // turns "no car" into "a nil allowance" upstream — `authorized.box25` itself
  // stays `number | null` all the way from the row.
  const capitalAllowances = authorized ? (authorized.box25 ?? 0) : 0;
  // Box 24.1 comes from the snapshot too, never recomputed here — same reason as
  // box 25: the figure must be the one the customer authorised, not one derived
  // from a request body. Zero when there is no authorisation, which is the
  // calculator path, where nothing about a vehicle is ever asked.
  const zeroEmissionCarAllowance = authorized ? (authorized.box24_1 ?? 0) : 0;

  const figures: FilingFigures = {
    turnover,
    totalAllowableExpenses,
    cisDeducted,
    capitalAllowances,
    zeroEmissionCarAllowance,
    // The authorized snapshot is the source for box 10 as well as turnover and
    // expenses; recomputing it from a later answer would change a paid return.
    otherBusinessIncome: authorized ? authorized.box10 : 0,
  };

  // The generator is pure. Case-owned preflight persists the finished PDF;
  // other formats continue to discard the personal details after the request.
  const prepared = prepareSa103sReturn({ personal, figures });

  // One parse of the URL, shared by both format branches below.
  // Preflight renders and stores the actual completed PDF. It discloses no
  // bytes or Storage URL, so the payment gate still controls the clean return.
  if (format === "preflight") {
    if (!authorizedLeadId || !authorized) {
      return NextResponse.json(
        { ok: false, error: "Not found." },
        { status: 404 },
      );
    }
    try {
      const templates = await loadFilingTemplates(request);
      const pdf = await fillPreparedReturnPdf(prepared, templates, {
        overlayCoordinates: SA103S_PDF_LAYOUT_SIGNED_OFF,
        calculationLines: calculationReportLines(
          prepared,
          authorized.answerSummary,
          authorized,
        ),
      });
      const figureDigest = await preparedArtifactDigest(authorized);
      const replacesArtifactId = hadAuthorizationBeforePreflight
        ? await getAuthorizationStore().latestPreparedArtifactId(
            authorizedLeadId,
          )
        : null;
      if (replacesArtifactId === "unavailable") {
        throw new Error("Prepared PDF binding unavailable");
      }
      const artifactId = await getPreparedArtifactStore().stage({
        leadId: authorizedLeadId,
        figureDigest,
        bytes: pdf,
        ...(replacesArtifactId ? { replacesArtifactId } : {}),
      });
      if (!artifactId) throw new Error("Prepared PDF could not be stored");
      // An already-authorised customer is regenerating their immutable figure,
      // usually after a failed charge or the retention window. The new artifact
      // can qualify a retry, but remains payment-gated for download.
      if (
        hadAuthorizationBeforePreflight &&
        !(await getPreparedArtifactStore().markReady(
          artifactId,
          authorizedLeadId,
          figureDigest,
        ))
      ) {
        throw new Error("Prepared PDF could not be marked ready");
      }
      if (
        draftValues &&
        !(await getFilingDraftStore().markReviewed(
          authorizedLeadId,
          draftValues,
          figureDigest,
        ))
      ) {
        throw new Error("Filing details could not be saved");
      }
      return NextResponse.json(
        { ok: true, artifactId, figureDigest },
        { status: 200 },
      );
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error:
            "We couldn't prepare your PDF. Please try again before paying.",
        },
        { status: 503 },
      );
    }
  }

  // `?format=pdf` returns the filled OFFICIAL HMRC SA100 + SA103S to print & post; `?format=boxes`
  // (below) returns the online handover; anything else keeps the existing HTML preparation aid
  // (back-compatible).
  if (format === "pdf") {
    let pdf: Uint8Array<ArrayBuffer>;
    try {
      const templates = await loadFilingTemplates(request);
      // Coordinate overlays follow the sign-off gate, so the customer never receives
      // unverified box placement: while it's closed they get the official forms with only
      // HMRC's own named fields filled, and complete the rest from the on-screen box guide.
      pdf = await fillPreparedReturnPdf(prepared, templates, {
        overlayCoordinates: SA103S_PDF_LAYOUT_SIGNED_OFF,
        calculationLines: authorized
          ? calculationReportLines(
              prepared,
              authorized.answerSummary,
              authorized,
            )
          : undefined,
      });
    } catch {
      // Never leak internals (or PII); a generic 500 is enough for the client to retry.
      return NextResponse.json(
        { ok: false, error: "We couldn't prepare your PDF. Please try again." },
        { status: 500 },
      );
    }
    // Wrap the bytes in a Blob — a properly-typed BodyInit (a bare Uint8Array trips the
    // Response body types). Valid on the Workers runtime.
    return new NextResponse(new Blob([pdf], { type: "application/pdf" }), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        // The tax year is "2025/26", and a "/" in a filename is a path separator — it leaves
        // the browser to sanitise or mangle the download name. Use the hyphenated form.
        "content-disposition": `attachment; filename="prepared-tax-return-${normalizeTaxYear(prepared.sa100.taxYear)}.pdf"`,
      },
    });
  }

  // `?format=boxes` — the ONLINE handover: the same `prepared` object the PDF branch just
  // used, reshaped for someone typing into their own HMRC account. It sits AFTER every check
  // above deliberately, so the tax-year, turnover, loss, TR2 and declaration refusals are
  // shared with the paper route rather than reimplemented for this one.
  //
  // THE TAX-YEAR CHECK LOOKS RELAXABLE HERE AND IS NOT. This branch needs no PDF template, so
  // "we only hold one form year" reads like it doesn't apply — but SA103S_BOX_MAP is signed off
  // for 2025/26 only and config/tax-rates.ts holds that one year, while TAX_YEAR_OPTIONS offers
  // four. A 2022/23 handover would be right-looking numbers off the wrong table, with nothing
  // on screen to reveal it.
  if (format === "boxes") {
    return NextResponse.json(
      { ok: true, handover: onlineHandoverFrom(prepared) },
      { status: 200 },
    );
  }

  const html = renderPreparedReturnHtml(prepared);
  return NextResponse.json({ ok: true, html }, { status: 200 });
}
