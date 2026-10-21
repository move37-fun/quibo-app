/**
 * Prepare the official SA100/SA103S pack. Verified case owners preflight a
 * private handwritten pack without identity or declaration questions; document
 * output requires successful payment and the immutable authorization binding.
 * Both session/MFA and unexpired token proofs retain the year, region, turnover
 * and loss gates. Preflight returns identifiers only, never PDF bytes or a URL.
 *
 * The independent anonymous printed-form mode accepts only caller-supplied
 * figures and keeps its full identity, trading and declaration validation.
 * No private case state is exposed through that path. Never log personal data.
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
import { newPreparationProfile } from "@/config/pdf-rendering";
import { isSupportedTaxRegion, isTaxRegion } from "@/config/tax-rates";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { resolvePaymentReceiptPurchase } from "@/lib/billing/payment-receipt-store";
import { returnEntitlement } from "@/lib/billing/return-entitlement";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { onlineFilingPdf } from "@/lib/filing/online-filing-pdf";
import { onlineHandoverFrom } from "@/lib/filing/online-handover";
import { isTradingLoss, preparePaidReturn } from "@/lib/filing/paid-return";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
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
} from "@/lib/filing/sa103s-return";
import { snapshotFromCaseFigure } from "@/lib/filing/snapshot-from-case-figure";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getRenderingProfileStore } from "@/lib/pdf-rendering/profile-store";
import {
  profileFromLookup,
  RenderFailure,
  type RenderingProfileId,
} from "@/lib/pdf-rendering/profiles";
import { renderPreparedPack } from "@/lib/pdf-rendering/render-pack";
import {
  type AuthorizedFigures,
  getAuthorizationStore,
} from "@/lib/recompute/authorization-store";
import {
  type CaseFigureSubject,
  loadCaseFigure,
} from "@/lib/recompute/load-case-figure";
import {
  downloadDependencies,
  downloadRevision,
} from "@/lib/return-revisions/download";
import { readOriginalPaidReturn } from "@/lib/return-revisions/original";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";
import { revisionErrorResponse } from "@/lib/return-revisions/service";
import { loadRevisionView } from "@/lib/return-revisions/view";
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
  // A receipt is a read-only purchase capability, never another case ownership proof.
  // Reject mixed claims and other formats before resolving it, so it cannot reach
  // preparation, revision publishing, or the anonymous body-supplied figure branch.
  let receiptPurchase: Awaited<
    ReturnType<typeof resolvePaymentReceiptPurchase>
  > = null;
  if (body.downloadToken !== undefined) {
    if (
      (format !== "pdf" && format !== "boxes") ||
      body.ownership !== undefined ||
      body.authorizedCase !== undefined ||
      body.authorisedCase !== undefined ||
      body.revisionId !== undefined
    )
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    try {
      receiptPurchase = await resolvePaymentReceiptPurchase(body.downloadToken);
    } catch {
      return NextResponse.json(
        { error: "download_unavailable" },
        { status: 503 },
      );
    }
    if (!receiptPurchase)
      return NextResponse.json({ error: "not_found" }, { status: 404 });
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

  // Explicit but malformed proof must never become an anonymous request.
  if (
    (body.ownership !== undefined && !parseCaseOwnership(body.ownership)) ||
    (rawAuthorized !== undefined && !legacyLeadId)
  ) {
    return NextResponse.json(
      { ok: false, error: "Invalid ownership." },
      { status: 400 },
    );
  }

  if (body.revisionId !== undefined) {
    const owner = ownership
      ? await resolveRevisionOwnership(ownership, "archive")
      : null;
    if (!owner)
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (
      (format !== "pdf" && format !== "boxes") ||
      typeof body.revisionId !== "string" ||
      !body.revisionId
    )
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    if (format === "boxes") {
      // View resolves the selected publication against its paid purchase and owner.
      // Drafts never fall back to original or live figures, and no renderer is needed.
      const view = await loadRevisionView(owner, body.revisionId);
      if (view.kind === "error") return revisionErrorResponse(view);
      if (view.selected?.status !== "published")
        return NextResponse.json(
          { error: "revision_required" },
          { status: 409 },
        );
      return NextResponse.json(
        {
          ok: true,
          handover: onlineHandoverFrom(
            preparePaidReturn(view.selected.snapshot, {
              retained: true,
              delivery: "online",
            }),
          ),
        },
        { headers: { "cache-control": "private, no-store" } },
      );
    }
    const result = await downloadRevision(
      owner,
      body.revisionId,
      downloadDependencies(request),
    );
    if ("kind" in result) return revisionErrorResponse(result);
    return new Response(new Uint8Array(result.bytes), {
      headers: {
        "content-type": "application/pdf",
        "cache-control": "private, no-store",
        "content-disposition": 'attachment; filename="revised-tax-return.pdf"',
      },
    });
  }

  /** The lead a verified proof resolved to, or null in the anonymous mode. */
  let authorizedLeadId: string | null = null;
  let authorized: AuthorizedFigures | null = null;
  let hadAuthorizationBeforePreflight = false;
  let preflightSubject: CaseFigureSubject | null = null;
  if (ownership || receiptPurchase) {
    /** Narrowed to a real lead by every branch of the exhaustive switch below. */
    let resolvedLeadId: string = receiptPurchase?.leadId ?? "";
    if (ownership)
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
          // Retained PDFs and filing guides are existing paid entitlements even
          // when new token purchases are disabled. The entitlement check below
          // rejects unpaid holders before preparing either format.
          if (
            !TOKEN_JOURNEY_STEPPED &&
            format !== "pdf" &&
            format !== "boxes"
          ) {
            return NextResponse.json(
              { ok: false, error: "Not found." },
              { status: 404 },
            );
          }

          // ⛔ THE LEAD COMES FROM THE TOKEN AND FROM NOWHERE ELSE.
          // `TokenCaseOwnership` carries no lead id by construction, so there is
          // nothing here for a caller to assert — the same rule the authorise,
          // preview and declaration routes state on their own token branches.
          const resolved =
            await getCisDocumentStore().findLeadForUnexpiredToken(
              ownership.token,
            );
          if (
            !TOKEN_JOURNEY_STEPPED &&
            resolved &&
            (await returnEntitlement(resolved)).kind !== "ready"
          )
            return NextResponse.json(
              { ok: false, error: "Not found." },
              { status: 404 },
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

    const original =
      receiptPurchase?.original ??
      (await readOriginalPaidReturn(authorizedLeadId));
    if (original === "unavailable")
      return NextResponse.json(
        { ok: false, error: "Please try again shortly." },
        { status: 503 },
      );

    // ⛔ ONE SNAPSHOT READ FOR BOTH PROOFS, deliberately below the switch. The
    // 409 is the same refusal, with the same wording, whichever door the caller
    // came through — a token does not relax it, and the two cannot drift.
    //
    // REFUSE rather than fall back to the body. A missing snapshot is also what
    // a store outage looks like, and quietly preparing the return from
    // whatever the browser sent would defeat the guarantee in one line.
    if (original) {
      authorized = original.figures;
      hadAuthorizationBeforePreflight = true;
    } else if (format === "preflight") {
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
    // Keep historical paid artifacts intact. New packs contain financials only;
    // all personal and unanswered fields are deliberately left for handwriting.
    const digest = await preparedArtifactDigest(authorized);
    // The customer buys an online guide. A loss has no approved paper-PDF
    // placement, so verify its complete online handover before charging and
    // leave the retained PDF route closed for that snapshot.
    if (format === "preflight" && isTradingLoss(authorized)) {
      try {
        onlineHandoverFrom(
          preparePaidReturn(authorized, { retained: true, delivery: "online" }),
        );
        return NextResponse.json({
          ok: true,
          delivery: "online",
          figureDigest: digest,
        });
      } catch {
        return NextResponse.json(
          {
            ok: false,
            error:
              "We couldn't prepare your filing guide. Please try again before paying.",
          },
          { status: 409 },
        );
      }
    }
    const artifactId = original
      ? original.artifactId
      : await getAuthorizationStore().latestPreparedArtifactId(
          authorizedLeadId,
        );
    if (artifactId === "unavailable") {
      return NextResponse.json(
        { ok: false, error: "Please try again shortly." },
        { status: 503 },
      );
    }
    const store = getPreparedArtifactStore();
    // An intact purchased original remains available during registry/renderer outages.
    const existing =
      format === "pdf" && artifactId
        ? await store.readyById(artifactId, authorizedLeadId, digest)
        : null;
    // Replace obsolete cover instructions on delivery, including cached purchases.
    // The stored original and all of its financial pages remain unchanged.
    const purchasedTaxYear = authorized.taxYear;
    const pdfResponse = async (bytes: Uint8Array) =>
      new Response(await onlineFilingPdf(bytes, purchasedTaxYear), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "cache-control": "private, no-store",
          "content-disposition":
            'attachment; filename="prepared-tax-return.pdf"',
        },
      });
    if (existing) return pdfResponse(existing.bytes);

    let prepared: ReturnType<typeof preparePaidReturn>;
    try {
      prepared = preparePaidReturn(authorized, {
        retained: true,
        delivery: format === "boxes" ? "online" : "pdf",
      });
    } catch (error) {
      const code =
        error instanceof Error ? error.message : "return_unavailable";
      return NextResponse.json(
        { ok: false, error: code, code },
        { status: 400 },
      );
    }
    if (format === "preflight" || format === "pdf") {
      try {
        let profile: RenderingProfileId;
        if (artifactId) {
          profile = profileFromLookup(
            await getRenderingProfileStore().lookup(
              artifactId,
              authorizedLeadId,
              digest,
            ),
          );
        } else {
          profile =
            hadAuthorizationBeforePreflight || format === "pdf"
              ? "legacy-v1"
              : newPreparationProfile();
        }
        if (format === "pdf") {
          const replacement = await store.latestReady(
            authorizedLeadId,
            digest,
            artifactId ?? undefined,
            profile,
          );
          if (replacement) return pdfResponse(replacement.bytes);
        }
        const bytes = await renderPreparedPack({
          snapshot: authorized,
          request,
          profile,
        });
        const stagedId = await store.stage({
          leadId: authorizedLeadId,
          figureDigest: digest,
          bytes,
          renderingProfile: profile,
          ...(artifactId ? { replacesArtifactId: artifactId } : {}),
        });
        if (!stagedId) throw new Error("PDF staging failed");
        // A replacement belongs to the same immutable authorization, and is
        // readable only through its digest/previous-artifact binding after payment.
        if (
          (hadAuthorizationBeforePreflight || format === "pdf") &&
          !(await store.markReady(stagedId, authorizedLeadId, digest))
        ) {
          throw new Error("PDF readiness failed");
        }
        return format === "pdf"
          ? pdfResponse(bytes)
          : NextResponse.json({
              ok: true,
              artifactId: stagedId,
              figureDigest: digest,
            });
      } catch (error) {
        console.error("[filing] PDF preparation failed", {
          outcome:
            error instanceof RenderFailure ? error.code : "conversion_failed",
        });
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
    // Existing paid API consumers may still request an HTML/box handover.
    // Every format has passed the same successful-payment guard above.
    if (format === "boxes")
      return NextResponse.json(
        {
          ok: true,
          handover: onlineHandoverFrom(prepared),
        },
        { headers: { "cache-control": "private, no-store" } },
      );
    return NextResponse.json({
      ok: true,
      html: renderPreparedReturnHtml(prepared),
    });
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

  const rawPersonal = body.personal;
  const rawFigures = body.figures;
  if (
    typeof rawPersonal !== "object" ||
    rawPersonal === null ||
    // Figures are required ONLY in the anonymous mode — the dashboard has none
    // to send, which is the point.
    typeof rawFigures !== "object" ||
    rawFigures === null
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
  const line1 = asRequired(addr.line1);
  const town = asRequired(addr.town);
  const postcode = asRequired(addr.postcode);
  const businessPostcode = asRequired(p.businessPostcode);
  // In authorised mode the year comes from the SNAPSHOT, not the browser: it is
  // an input to the figures, and a year read separately could disagree with the
  // table they were computed on. Every existing year refusal below still runs
  // against it — a snapshot from a year we no longer hold a form for must be
  // rejected exactly like a hand-posted one.
  const taxYear = asRequired(p.taxYear);
  // Which income tax bands the SA110 figures are computed against. Anything that
  // isn't a region we offer is REJECTED below rather than defaulted: silently
  // falling back to rest-of-UK would print understated tax for a Scottish subbie on
  // a return they sign and post, which is the same class of failure as the
  // wrong-tax-year trap this route already guards.
  // Same substitution as the tax year, and re-narrowed through `isTaxRegion`
  // rather than trusted: the store widens the stored text to `TaxRegion` on the
  // way out without checking it, so an old row holding a region we have since
  // stopped recognising must fail the gate below, not slip past it.
  const regionSource = p.region;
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

  // Every TR2 answer is required; additional return types do not prevent preparation.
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

  // TR2 answers are printed truthfully. Customers complete any additional schedules
  // themselves before filing; the cover sheet explains what this pack contains.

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
  const turnover = asMoney(f.turnover);
  const totalAllowableExpenses = asMoney(f.totalAllowableExpenses);
  const cisDeducted = asMoney(f.cisDeducted);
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
  const otherBusinessIncome = 0;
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
    // Print the supplied details; tax identifiers are completed by hand.
    identifiers: "printed",
    fullName,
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
  const capitalAllowances = 0;
  // Box 24.1 comes from the snapshot too, never recomputed here — same reason as
  // box 25: the figure must be the one the customer authorised, not one derived
  // from a request body. Zero when there is no authorisation, which is the
  // calculator path, where nothing about a vehicle is ever asked.
  const zeroEmissionCarAllowance = 0;

  const figures: FilingFigures = {
    turnover,
    totalAllowableExpenses,
    cisDeducted,
    capitalAllowances,
    zeroEmissionCarAllowance,
    // The authorized snapshot is the source for box 10 as well as turnover and
    // expenses; recomputing it from a later answer would change a paid return.
    otherBusinessIncome: 0,
  };

  // The generator is pure. Case-owned preflight persists the finished PDF;
  // other formats continue to discard the personal details after the request.
  const prepared = prepareSa103sReturn({ personal, figures });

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
    return new NextResponse(
      new Blob([await onlineFilingPdf(pdf, prepared.sa100.taxYear)], {
        type: "application/pdf",
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          // The tax year is "2025/26", and a "/" in a filename is a path separator — it leaves
          // the browser to sanitise or mangle the download name. Use the hyphenated form.
          "content-disposition": `attachment; filename="prepared-tax-return-${normalizeTaxYear(prepared.sa100.taxYear)}.pdf"`,
        },
      },
    );
  }

  // `?format=boxes` — the ONLINE handover: the same `prepared` object the PDF branch just
  // used, reshaped for someone typing into their own HMRC account. It sits AFTER every check
  // above deliberately, so the tax-year, turnover, loss and declaration refusals are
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
