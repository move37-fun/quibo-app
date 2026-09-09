/**
 * POST /api/dashboard/documents/file-url — a SIGNED-IN customer opens one of their own
 * uploaded documents.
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
 * THE OWNERSHIP CHECK is the same rule as the other three /api/dashboard routes:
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
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getServiceSupabase } from "@/lib/supabase/server";

// Never prerender / cache — this mints a credential.
export const dynamic = "force-dynamic";

/** How long a customer's own document stays readable. Matches the admin route. */
const TTL_SECONDS = 60;

type Kind = "statement" | "cis";

const notFound = () =>
  NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });

export async function POST(request: Request) {
  // Matches the surface that links to it: with the dashboard dark there is no page to
  // open a document from, so this route must not be the one thing still reachable.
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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  const leadId = typeof body.leadId === "string" ? body.leadId.trim() : "";
  const groupId = typeof body.groupId === "string" ? body.groupId.trim() : "";
  const kind: Kind | null =
    body.kind === "statement" || body.kind === "cis" ? body.kind : null;
  // Number, not a numeric string: an index is an array position, and coercing "1e0" or
  // " 1 " into one is exactly the sort of latitude an addressing parameter should not have.
  const index = typeof body.index === "number" ? body.index : Number.NaN;

  if (
    leadId.length === 0 ||
    groupId.length === 0 ||
    kind === null ||
    !Number.isInteger(index) ||
    index < 0
  ) {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  // THE OWNERSHIP CHECK. Re-derive the set this session may act on, from its own
  // verified email, and require membership.
  const cases = await findAdoptableCases(profile.email);
  if (!cases.some((c) => c.leadId === leadId)) return notFound();

  const resolved =
    kind === "statement"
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
      actor: profile,
      subjectType: "file",
      subjectId: `${resolved.bucket}/${resolved.path}`,
      leadId,
      outcome: "failed",
      metadata: {
        bucket: resolved.bucket,
        via: "customer_dashboard",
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
    actor: profile,
    subjectType: "file",
    subjectId: `${resolved.bucket}/${resolved.path}`,
    leadId,
    metadata: {
      bucket: resolved.bucket,
      via: "customer_dashboard",
      ttlSeconds: TTL_SECONDS,
    },
  });
  if (!recorded) {
    console.error(
      "[audit] customer file access withheld — audit row could not be written",
      { actor: profile.email, bucket: resolved.bucket },
    );
    return NextResponse.json(
      { ok: false, error: "audit_unavailable" },
      { status: 503 },
    );
  }

  return NextResponse.json({ ok: true, url });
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
