/**
 * POST /api/return-declaration — record the pre-submit declaration.
 *
 * Runs on the Cloudflare Worker (server). Validates that EVERY required statement was
 * confirmed and writes via the active DeclarationStore (Supabase when configured,
 * in-memory otherwise). The client disable is a courtesy; this route is the
 * authoritative gate — it rejects unless all statements are true. Mirrors
 * app/api/leads/route.ts.
 *
 * ⛔ THE LEAD IS RESOLVED SERVER-SIDE, NEVER TAKEN FROM THE BODY (Stage 4,
 * 16 Sep 2026). Until this change the route read `leadId` straight off the
 * request with no session and no token behind it, and then wrote a row saying
 * "I confirm this return is accurate and I am personally responsible" against
 * it. That attestation was forgeable against any lead id by anyone who could
 * POST, and a forged one is indistinguishable afterwards from a real one: the
 * table is append-only evidence, so there is nothing later to contradict it.
 *
 * The caller now offers the SAME `CaseOwnership` discriminant every other
 * token-capable route takes, and each member is re-derived here:
 *
 *   - `session` names a lead, which is checked against `findAdoptableCases` on
 *     THIS session's own verified address. A lead outside that set 404s rather
 *     than confirming it exists. Deliberately the same check
 *     `/api/prepared-return` makes, and with the same helper: the two routes run
 *     back to back in one flow, so a stricter gate on either would stall it.
 *   - `token` carries the upload link and no lead id at all. The lead comes from
 *     `findLeadForUnexpiredToken` and from nowhere else.
 *
 * ⛔ AND A DECLARATION WITH NO LEAD IS NO LONGER WRITEABLE. `ownership` is
 * required rather than optional precisely so a mounter cannot omit its proof and
 * fall back to the old unauthenticated path — which is the hole being closed —
 * and so `CisUploadForm`, which used to mount the gate with no lead id at all,
 * can no longer record an attestation attached to nobody.
 */

import { NextResponse } from "next/server";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getCurrentProfile } from "@/lib/admin/session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import {
  type Declaration,
  type DeclarationConfirmations,
  getDeclarationStore,
} from "@/lib/declarations/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { loadRevisionCandidate } from "@/lib/return-revisions/candidate";

import {
  type OwnedRevisionCase,
  resolveRevisionOwnership,
} from "@/lib/return-revisions/ownership";
import { resolvePaidPurchase } from "@/lib/return-revisions/purchase";
import { revisionErrorResponse } from "@/lib/return-revisions/service";
import { getRevisionStore } from "@/lib/return-revisions/store";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

/**
 * ONE refusal for every unprovable claim, and that is the point.
 *
 * An unknown token, an expired one, a revoked one, a lead this session does not
 * own and nobody signed in at all must be indistinguishable: any difference
 * between them turns this route into an oracle for which tokens and which leads
 * are real.
 */
const notFound = () =>
  NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });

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

  // ⛔ OWNERSHIP FIRST, BEFORE THE CONFIRMATIONS ARE EVEN LOOKED AT. A caller
  // who cannot prove they may act on a case must learn nothing from the shape
  // of the refusal, including whether their statements would have passed.
  const ownership = parseCaseOwnership(body.ownership);
  if (!ownership) {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  /** The case this declaration is recorded against, resolved by us, not claimed. */
  let leadId: string;
  let revisionOwner: OwnedRevisionCase | null = null;
  if (body.revisionId !== undefined) {
    revisionOwner = await resolveRevisionOwnership(ownership);
    if (!revisionOwner) return notFound();
    if (
      !isNonEmpty(body.revisionId) ||
      typeof body.expectedFigureDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(body.expectedFigureDigest)
    ) {
      return NextResponse.json(
        { ok: false, error: "Invalid request." },
        { status: 400 },
      );
    }
    leadId = revisionOwner.leadId;
  } else
    switch (ownership.kind) {
      case "session": {
        // Re-derived from the VERIFIED session address, exactly as
        // `/api/prepared-return` does it — `findAdoptableCases` has no session of
        // its own and trusts its caller to have verified the address.
        const profile = await getCurrentProfile();
        const cases = profile?.email
          ? await findAdoptableCases(profile.email)
          : [];
        if (!cases.some((c) => c.leadId === ownership.leadId))
          return notFound();
        leadId = ownership.leadId;
        break;
      }
      case "token": {
        // ⛔ THE JOURNEY FLAG GATES THIS BRANCH, AND ONLY THIS BRANCH (16 Sep
        // 2026), for the same reason as its three siblings on the token close.
        // This route carries no flag of its own at all, and the only screen that
        // offers a token holder the declaration is `/upload/<token>/return`,
        // which needs `TOKEN_JOURNEY_STEPPED` — deliberately absent from
        // production's `wrangler.jsonc`. So without this check the page was dark
        // in production while this branch stayed live, and a holder of ANY
        // production upload link could record a return declaration with no page
        // and no sign-in. It writes no money and no document, which is why it is
        // the least severe of the four, but it is a legal attestation and it is
        // the last piece that kept "Stage 4 is staging only" from being true.
        //
        // ⛔ BEFORE THE TOKEN IS READ, and answering EXACTLY as an unknown token
        // does, so the gate cannot become an oracle for which tokens are real.
        //
        // ⛔ THE SESSION BRANCH IS DELIBERATELY UNTOUCHED: the live paper-post
        // dashboard records declarations in production today and must keep
        // working exactly as it does.
        if (!TOKEN_JOURNEY_STEPPED) return notFound();

        // ⛔ THE LEAD COMES FROM THE TOKEN AND FROM NOWHERE ELSE.
        // `TokenCaseOwnership` carries no lead id by construction, so there is
        // nothing here for a caller to assert.
        const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
          ownership.token,
        );
        // `findLeadForUnexpiredToken` already collapses unknown, expired and
        // revoked into one null; this keeps that property.
        if (!resolved) return notFound();
        leadId = resolved;
        break;
      }
    }

  const raw = body.confirmations;
  if (typeof raw !== "object" || raw === null) {
    return NextResponse.json(
      { ok: false, error: "Please confirm each statement to continue." },
      { status: 400 },
    );
  }

  // Build the confirmations map strictly from the known statement ids, requiring each
  // one to be exactly `true`. Any missing/false/extra value fails the gate — Aaron
  // ruled out partial or conditional confirmation.
  const source = raw as Record<string, unknown>;
  const confirmations = {} as DeclarationConfirmations;
  for (const id of DECLARATION_STATEMENT_IDS) {
    if (source[id] !== true) {
      return NextResponse.json(
        {
          ok: false,
          error: "Please tick every box to confirm before submitting.",
        },
        { status: 400 },
      );
    }
    confirmations[id] = true;
  }

  const declaration: Declaration = {
    confirmations,
    declarationVersion: DECLARATION_VERSION,
    // Recorded server-side at request time — the moment we accept the fully-confirmed
    // declaration (trustworthy, not dependent on the client clock).
    declaredAt: new Date().toISOString(),
    // The lead this route RESOLVED. `body.leadId` is not read anywhere on this
    // route any more, deliberately: reading it is the whole attack.
    leadId,
    product: isNonEmpty(body.product) ? body.product.trim() : undefined,
    source: isNonEmpty(body.source) ? body.source.trim() : undefined,
  };

  if (revisionOwner && typeof body.revisionId === "string") {
    const store = getRevisionStore();
    const draft = await store.getRevision(body.revisionId, leadId);
    if (draft === "unavailable")
      return revisionErrorResponse({ kind: "error", code: "unavailable" });
    if (!draft || draft.leadId !== leadId) return notFound();
    if (draft.status !== "draft")
      return revisionErrorResponse({
        kind: "error",
        code: "revision_required",
      });
    const purchase = await resolvePaidPurchase(leadId, revisionOwner.taxYear);
    if ("kind" in purchase) return revisionErrorResponse(purchase);
    if (draft.purchaseId !== purchase.id) return notFound();
    const candidate = await loadRevisionCandidate(revisionOwner, purchase);
    if ("kind" in candidate) return revisionErrorResponse(candidate);
    if (candidate.digest !== body.expectedFigureDigest)
      return revisionErrorResponse({ kind: "error", code: "figure_changed" });
    declaration.revisionId = draft.id;
    declaration.figureDigest = candidate.digest;
    const result = await getDeclarationStore().save(declaration);
    return NextResponse.json(
      { ...result, ...(result.ok ? { figureDigest: candidate.digest } : {}) },
      { status: result.ok ? 201 : 500 },
    );
  }
  const result = await getDeclarationStore().save(declaration);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
