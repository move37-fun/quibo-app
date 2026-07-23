/**
 * POST /api/prepared-return — prepare a print-ready SA100 + SA103S from the subbie's
 * details + the figures already in their calculator state, and return the HTML they
 * print, sign and post themselves. Software-not-agent: we prepare, they file.
 *
 * STATELESS by design: the personal details (name / UTR / NI / address) flow through
 * this request only — they are used to render the return and are NEVER persisted. There
 * is no store, no Supabase write, and no PII at rest. Mirrors the shape of
 * app/api/return-declaration/route.ts (manual server-side validation, `{ ok, ... }` body).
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
import { SA103S_PDF_LAYOUT_SIGNED_OFF } from "@/config/hmrc-pdf-layout";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { isValidNino, isValidUtr } from "@/lib/cis-documents/validation";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { fillPreparedReturnPdf } from "@/lib/filing/sa103s-pdf";
import {
  type FilingFigures,
  type FilingPersonalDetails,
  prepareSa103sReturn,
  renderPreparedReturnHtml,
} from "@/lib/filing/sa103s-return";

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

  const rawPersonal = body.personal;
  const rawFigures = body.figures;
  if (
    typeof rawPersonal !== "object" ||
    rawPersonal === null ||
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
  const utr = asRequired(p.utr);
  const nino = asRequired(p.nino);
  const line1 = asRequired(addr.line1);
  const town = asRequired(addr.town);
  const postcode = asRequired(addr.postcode);
  const taxYear = asRequired(p.taxYear);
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
        error: "That UTR doesn't look right — it should be 10 digits.",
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
  if (!taxYear) {
    return NextResponse.json(
      { ok: false, error: "Please choose a tax year." },
      { status: 400 },
    );
  }

  // Figures — client-supplied (the estimate is computed client-side, like the box guide),
  // so we don't recompute them here, but we DO re-validate their shape/bounds and never
  // trust the payload blindly.
  const f = rawFigures as Record<string, unknown>;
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

  // Declaration gate — the subbie must confirm every fixed statement before we prepare the
  // return (Aaron's requirement). This route is the AUTHORITATIVE gate, exactly like the
  // UTR/NI/figures checks above: it re-validates the confirmations carried in this request
  // and refuses to prepare anything (pdf OR html) unless they all pass. The confirmation is
  // NOT persisted here — the flow stays stateless; DeclarationGate records its own evidence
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
          "This declaration is out of date — please reload the page and try again.",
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
    fullName,
    utr,
    nino,
    address: { line1, line2, town, postcode },
    taxYear,
  };
  const figures: FilingFigures = {
    turnover,
    totalAllowableExpenses,
    cisDeducted,
  };

  // Pure generator — no store, no Supabase, no persistence. The output (HTML or PDF) is the
  // only thing produced; the personal details are discarded when this request ends.
  const prepared = prepareSa103sReturn({ personal, figures });

  // `?format=pdf` returns the filled OFFICIAL HMRC SA100 + SA103S to print & post; anything
  // else keeps the existing HTML preparation aid (back-compatible).
  if (new URL(request.url).searchParams.get("format") === "pdf") {
    let pdf: Uint8Array<ArrayBuffer>;
    try {
      const templates = await loadFilingTemplates(request);
      // SA103S coordinate overlay stays dark until Aaron signs the layout off, so the
      // customer never receives unverified box placement — they get the filled SA100 + a
      // blank SA103S to complete from the on-screen box guide.
      pdf = await fillPreparedReturnPdf(prepared, templates, {
        overlaySa103s: SA103S_PDF_LAYOUT_SIGNED_OFF,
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
        "content-disposition": `attachment; filename="prepared-tax-return-${prepared.sa100.taxYear}.pdf"`,
      },
    });
  }

  const html = renderPreparedReturnHtml(prepared);
  return NextResponse.json({ ok: true, html }, { status: 200 });
}
