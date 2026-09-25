/**
 * POST /api/dashboard/documents/file-url — a customer opens one of their own
 * uploaded documents.
 *
 * ⚠️ TWO DOORS SINCE 22 SEP 2026, on the SHARED `CaseOwnership` discriminant the
 * answers, dispositions, authorise, prepared-return and return-declaration
 * routes already take. `session` is the signed-in dashboard; `token` is the
 * tokenised journey, which has no session at all.
 *
 * ⛔ THE TOKEN BRANCH IS A DELIBERATE REVERSAL, AND WORTH READING AS ONE. The
 * journey's questions page used to mount its opener with `batchId={null}`
 * specifically to withhold this, on the grounds that handing over a whole bank
 * statement is a materially bigger disclosure than the merchant names and
 * totals the cards already show. That reasoning is sound and the conclusion is
 * now different, because of what the same link already opens: the same token
 * authorises a charge, saves a card, takes the SA100 identity details and
 * hands over the finished return. A link that can file a return but not show
 * the statement it was built from asks the subbie to check our transcription
 * against a document we will not let them see.
 *
 * ⛔ WHAT IS NOT LOOSENED: everything below the ownership switch. The path is
 * still resolved server-side from rows proven to belong to the resolved case,
 * the URL still lives 60 seconds, and the disclosure is still FAIL-CLOSED on
 * its audit row. The token branch's row carries `actor: null` and
 * `via: "token_journey"`, because the token proves the CASE and never the
 * PERSON — the same split `POST /api/dashboard/dispositions` makes when it
 * leaves `decidedByProfileId` null.
 *
 * The customer-facing counterpart to POST /api/admin/file-url, and it borrows that
 * route's two hardest-won properties while differing in one:
 *
 *  1. MINT, THEN LOG, THEN DISCLOSE — and FAIL-CLOSED on the audit row. A signed URL is
 *     a read of a bank statement or an identity document, so an untraced disclosure must
 *     not exist. Logging first would be worse: a failed mint would leave a row asserting
 *     a disclosure that never happened.
 *  2. NO CLIENT-SUPPLIED STORAGE PATH, which is where this DIVERGES from the admin
 *     route. That one takes a `path` plus a bucket allowlist, because a staff member may
 *     legitimately read any lead's file. A customer may read only their own, so a path
 *     here would have to be re-checked against the case anyway — and getting that check
 *     wrong once turns the route into a reader of everybody's statements. Instead the
 *     body names a GROUP and an INDEX, and the path is resolved server-side from rows
 *     already proven to belong to this session.
 *
 * THE SESSION BRANCH'S OWNERSHIP CHECK is the same rule as the other
 * /api/dashboard routes:
 * `leadId` arrives in the body, so it is a claim and worth nothing on its own; it is
 * re-checked against `findAdoptableCases(profile.email)` — the session's OWN verified
 * email, never anything read from this request. A lead id outside that set gets 404,
 * never 403, because a 403 would confirm the id names a real case.
 *
 * Then a SECOND check, deliberately not folded into the first: the group row's own
 * `lead_id` must equal the verified lead. Belt and braces against a group id from
 * another case being paired with a lead id from this one — the one shape the ownership
 * check above cannot see.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { logAdminAction } from "@/lib/admin/audit";
import { createSignedUrl, listCisFiles } from "@/lib/admin/files";
import type { Profile } from "@/lib/admin/session";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { holdReference } from "@/lib/bank-statements/hold-reference";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getServiceSupabase } from "@/lib/supabase/server";

import { parseCaseOwnership } from "@/lib/upload/case-ownership";

// Never prerender / cache — this mints a credential.
export const dynamic = "force-dynamic";

/** How long a customer's own document stays readable. Matches the admin route. */
const TTL_SECONDS = 60;

type Kind = "statement" | "cis";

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

  // ⚠️ THE LEGACY `{ leadId }` SHAPE IS STILL ACCEPTED, and read as a session
  // claim. A dashboard tab left open across this deploy keeps posting it, and
  // the fallback costs one line where a 400 would break the one control on
  // that screen that opens a document. It is a CLAIM either way: the session
  // branch below re-derives the lead from the verified email regardless.
  const ownership =
    parseCaseOwnership(body.ownership) ??
    (typeof body.leadId === "string" && body.leadId.trim().length > 0
      ? ({ kind: "session", leadId: body.leadId.trim() } as const)
      : null);
  const groupId = typeof body.groupId === "string" ? body.groupId.trim() : "";
  const fileRef = typeof body.fileRef === "string" ? body.fileRef.trim() : "";
  const kind: Kind | null =
    body.kind === "statement" || body.kind === "cis" ? body.kind : null;
  // Number, not a numeric string: an index is an array position, and coercing "1e0" or
  // " 1 " into one is exactly the sort of latitude an addressing parameter should not have.
  const index = typeof body.index === "number" ? body.index : Number.NaN;
  const tokenReference = ownership?.kind === "token" && fileRef.length > 0;

  if (
    ownership === null ||
    (!tokenReference &&
      (groupId.length === 0 ||
        kind === null ||
        !Number.isInteger(index) ||
        index < 0))
  ) {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  // ==========================================================================
  // THE OWNERSHIP BRANCH — the only place the two proofs differ. It leaves two
  // facts behind and nothing below consults `ownership` again: which lead, and
  // who (if anyone) the disclosure is attributable to.
  // ==========================================================================
  let leadId: string;
  /** NULL on the token path: it proves the CASE, never the PERSON. */
  let actor: Profile | null;
  /** Which door, for the audit trail. Never conflate the two. */
  let via: "customer_dashboard" | "token_journey";

  switch (ownership.kind) {
    case "session": {
      // ⛔ THE DASHBOARD FLAG GATES THIS BRANCH ONLY, exactly as on the answers
      // and dispositions routes: the token journey must not go dark when the
      // dashboard does.
      if (!CUSTOMER_DASHBOARD_ENABLED) return notFound();

      const gate = await requireCustomerApiSession();
      if (gate.status === "mfa-required") return gate.response;
      const profile = gate.status === "ok" ? gate.profile : null;
      if (!profile?.email) {
        return NextResponse.json(
          { ok: false, error: "Please sign in and try again." },
          { status: 401 },
        );
      }

      // Re-derive the set this session may act on, from its own verified
      // email, and require membership.
      const cases = await findAdoptableCases(profile.email);
      if (!cases.some((c) => c.leadId === ownership.leadId)) return notFound();

      leadId = ownership.leadId;
      actor = profile;
      via = "customer_dashboard";
      break;
    }
    case "token": {
      // ⛔ NO DASHBOARD FLAG AND NO SESSION on this branch: the campaign
      // journey ends on a token surface, and requiring a session would
      // reintroduce the email round-trip it exists to remove.
      const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
        ownership.token,
      );
      // ⛔ THE SAME 404, WITH THE SAME BODY, FOR UNKNOWN AND EXPIRED ALIKE, so
      // the response cannot be used to learn that a link was ever real.
      if (!resolved) return notFound();

      leadId = resolved;
      actor = null;
      via = "token_journey";
      break;
    }
  }

  const resolved =
    tokenReference && ownership.kind === "token"
      ? await resolveTokenFileReference(leadId, ownership.token, fileRef)
      : kind === "statement"
        ? await resolveStatementPath(leadId, groupId, index)
        : await resolveCisPath(leadId, groupId, index);
  if (!resolved) return notFound();

  const url = await createSignedUrl(
    resolved.bucket,
    resolved.path,
    TTL_SECONDS,
  );
  if (!url) {
    // Record the attempt even though nothing was disclosed: "they tried to open a file
    // we could not produce" is a support signal, and the row costs nothing.
    await logAdminAction({
      action: "file_opened",
      actor,
      subjectType: "file",
      subjectId: `${resolved.bucket}/${resolved.path}`,
      leadId,
      outcome: "failed",
      metadata: {
        bucket: resolved.bucket,
        via,
        reason: "not_available",
      },
    });
    return NextResponse.json(
      { ok: false, error: "unavailable" },
      { status: 404 },
    );
  }

  // FAIL-CLOSED. `actor` is the CUSTOMER's own profile, and `via` marks the row so the
  // admin trail can never read a subbie opening their own statement as staff access —
  // the two are the same event class (a private object was disclosed by signed URL) but
  // very different facts about who saw what.
  const recorded = await logAdminAction({
    action: "file_opened",
    actor,
    subjectType: "file",
    subjectId: `${resolved.bucket}/${resolved.path}`,
    leadId,
    metadata: {
      bucket: resolved.bucket,
      via,
      ttlSeconds: TTL_SECONDS,
    },
  });
  if (!recorded) {
    // ⛔ NEITHER THE TOKEN NOR THE EMAIL IS LOGGED. The token IS the upload
    // link, and this line runs on the branch that has one; `via` plus the lead
    // id says everything an operator needs without putting a credential in a
    // log.
    console.error(
      "[audit] customer file access withheld: audit row could not be written",
      { via, leadId, bucket: resolved.bucket },
    );
    return NextResponse.json(
      { ok: false, error: "audit_unavailable" },
      { status: 503 },
    );
  }

  return NextResponse.json({ ok: true, url });
}

/** Resolve an opaque token-scoped file handle without sending database ids to the browser. */
async function resolveTokenFileReference(
  leadId: string,
  token: string,
  fileRef: string,
): Promise<Resolved | null> {
  const bank = getBankStatementStore();
  const batchIds = await bank.listBatchIdsForLead(leadId);
  if (batchIds) {
    for (const batchId of batchIds) {
      const batch = await bank.getBatch(batchId);
      if (!batch || batch.leadId !== leadId) continue;
      for (let index = 0; index < batch.files.length; index++) {
        if (holdReference(token, batchId, index) !== fileRef) continue;
        const path = batch.files[index]?.path;
        return path ? { bucket: "bank-statements", path } : null;
      }
    }
  }

  const client = getServiceSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from("cis_documents")
    .select("id, upload_token, submitted_at, statements_received_at")
    .eq("lead_id", leadId)
    .or("submitted_at.not.is.null,statements_received_at.not.is.null");
  if (error || !data) return null;
  for (const row of data) {
    const documentToken = String(row.upload_token ?? "");
    const documentId = String(row.id ?? "");
    if (!documentToken || !documentId) continue;
    const files = await listCisFiles(leadId, documentToken);
    for (let index = 0; index < files.length; index++) {
      if (holdReference(documentToken, documentId, index) !== fileRef) continue;
      const path = files[index]?.path;
      return path ? { bucket: "cis-statements", path } : null;
    }
  }
  return null;
}

interface Resolved {
  bucket: "bank-statements" | "cis-statements";
  path: string;
}

/**
 * The storage path of one file in a bank-statement batch, or null.
 *
 * Null covers every refusal — unknown batch, batch belonging to another case, index
 * past the end — so the caller returns one indistinguishable 404 and the route cannot
 * be used to tell those apart.
 */
async function resolveStatementPath(
  leadId: string,
  groupId: string,
  index: number,
): Promise<Resolved | null> {
  const batch = await getBankStatementStore().getBatch(groupId);
  // THE SECOND CHECK: this batch must belong to the case we just verified.
  if (!batch || batch.leadId !== leadId) return null;
  const path = batch.files[index]?.path;
  return path ? { bucket: "bank-statements", path } : null;
}

/**
 * The storage path of one CIS file, or null.
 *
 * The token is read server-side and used only to build the storage prefix — it never
 * enters a response, because it IS the upload link.
 */
async function resolveCisPath(
  leadId: string,
  groupId: string,
  index: number,
): Promise<Resolved | null> {
  const client = getServiceSupabase();
  if (!client) return null;

  const { data, error } = await client
    .from("cis_documents")
    .select("lead_id, upload_token, submitted_at, statements_received_at")
    .eq("id", groupId)
    .maybeSingle();
  if (error || !data) return null;
  // Same two conditions the listing applies: this lead's, and documents actually
  // arrived. BOTH arrival markers count, exactly as in loadCaseDocuments — narrowing
  // this to `submitted_at` alone would list the files-only batch on the dashboard and
  // then 404 every download of it.
  if (String(data.lead_id ?? "") !== leadId) return null;
  if (!data.submitted_at && !data.statements_received_at) return null;

  const token = data.upload_token ? String(data.upload_token) : "";
  if (!token) return null;

  const files = await listCisFiles(leadId, token);
  const path = files[index]?.path;
  return path ? { bucket: "cis-statements", path } : null;
}
