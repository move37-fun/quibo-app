/**
 * Admin-only: mint a short-lived signed URL for a private-bucket object.
 *
 * Gated by requireAdminApi (dashboard flag, then the admin role). The bucket must be on
 * the hard allowlist (isAdminBucket) so this can't be pointed at an arbitrary bucket.
 * The URL expires in 60s — enough to open once.
 *
 * ---------------------------------------------------------------------------
 * One of the app's two fail-closed paths (the other is POST /api/admin/login-link).
 * ---------------------------------------------------------------------------
 * Every other route treats the audit trail as a side effect. In both of these it is a
 * precondition, and for the same reason — they hand back a credential. Here specifically:
 * a signed URL is a staff member reading a customer's bank statement or CIS document,
 * and for a product holding UTR/NI, disclosing one with no record is the thing the trail
 * exists to prevent. So if the audit row can't be written, the URL is not returned.
 *
 * Order is mint → log → disclose, and it matters. createSignedUrl is an HMAC computed
 * in-process: nothing is granted, no quota is spent, and the string never leaves the
 * Worker, so a URL we withhold cost nothing. Logging first would be worse — a failed
 * mint would leave a row asserting a disclosure that never happened, and a trail
 * containing events that didn't occur is less trustworthy than one missing an event that
 * was blocked (the blocked case self-reports: the admin sees an error and retries).
 *
 * Fail-closed applies ONLY to the success branch: a missing object still 404s, and that
 * attempt is logged best-effort as `failed`.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { leadIdFromStoragePath } from "@/lib/admin/audit-fields";
import {
  createSignedUrl,
  createWhatsAppDocumentSignedUrl,
  isAdminBucket,
} from "@/lib/admin/files";
import { getDocumentStore } from "@/lib/documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    messageId?: unknown;
    documentId?: unknown;
    bucket?: unknown;
    path?: unknown;
  } | null;
  if (body?.messageId !== undefined) {
    if (
      typeof body.messageId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        body.messageId,
      )
    )
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    const client = getServiceSupabase();
    if (!client)
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    const { data: message, error: readError } = await client
      .from("whatsapp_messages")
      .select(
        "id,lead_id,direction,channel,twilio_sid,media_state,media_storage_path",
      )
      .eq("id", body.messageId)
      .maybeSingle();
    if (readError)
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    if (
      !message ||
      message.direction !== "inbound" ||
      message.channel !== "whatsapp" ||
      !message.twilio_sid?.startsWith("meta:wamid.") ||
      message.media_state !== "ready" ||
      message.media_storage_path !== `messages/${message.id}`
    )
      return NextResponse.json({ error: "not_available" }, { status: 404 });

    const url = await createWhatsAppDocumentSignedUrl(
      message.media_storage_path,
      60,
    );
    if (!url) {
      await logAdminAction({
        action: "file_opened",
        actor: profile,
        subjectType: "file",
        subjectId: message.id,
        leadId: message.lead_id,
        outcome: "failed",
        metadata: { bucket: "whatsapp-documents", reason: "not_available" },
      });
      return NextResponse.json({ error: "not_available" }, { status: 404 });
    }
    const recorded = await logAdminAction({
      action: "file_opened",
      actor: profile,
      subjectType: "file",
      subjectId: message.id,
      leadId: message.lead_id,
      metadata: { bucket: "whatsapp-documents" },
    });
    if (!recorded) {
      console.error(
        "[audit] WhatsApp document access withheld: audit row could not be written",
      );
      return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
    }
    return NextResponse.json({ url });
  }
  let bucket = body?.bucket;
  let path = body?.path;
  let documentLeadId: string | null | undefined;
  if (body?.documentId !== undefined) {
    if (typeof body.documentId !== "string" || !body.documentId.trim())
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    try {
      const document = await getDocumentStore().getById(body.documentId);
      if (!document)
        return NextResponse.json({ error: "not_available" }, { status: 404 });
      bucket = document.storageBucket;
      path = document.storagePath;
      documentLeadId = document.leadId;
    } catch {
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    }
  }
  if (
    typeof bucket !== "string" ||
    typeof path !== "string" ||
    !isAdminBucket(bucket)
  ) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  // Test copies must resolve by canonical ID so their durable audit facts never
  // retain a private file path after the case and file are deleted.
  if (path.startsWith("test/") && typeof body?.documentId !== "string")
    return NextResponse.json({ error: "bad_request" }, { status: 400 });

  // Both admin buckets prefix objects with the lead id, so the trail gets its lead
  // reference from the path itself — no extra query, no new trust in client input.
  const leadId =
    documentLeadId === undefined ? leadIdFromStoragePath(path) : documentLeadId;
  const subjectId =
    typeof body?.documentId === "string"
      ? body.documentId
      : `${bucket}/${path}`;

  const url = await createSignedUrl(bucket, path, 60);
  if (!url) {
    // Nothing was disclosed, so this is best-effort: record the attempt and 404.
    await logAdminAction({
      action: "file_opened",
      actor: profile,
      subjectType: "file",
      subjectId,
      leadId,
      outcome: "failed",
      metadata: { bucket, reason: "not_available" },
    });
    return NextResponse.json({ error: "not_available" }, { status: 404 });
  }

  const recorded = await logAdminAction({
    action: "file_opened",
    actor: profile,
    subjectType: "file",
    subjectId,
    leadId,
    metadata: { bucket },
  });

  if (!recorded) {
    // Withhold the URL — but say so loudly. Refusing the disclosure AND keeping no trace
    // of the attempt would destroy the very record this policy exists to guarantee, and
    // the Worker log is the only place left to put it.
    console.error(
      "[audit] file access withheld: audit row could not be written",
      { actor: profile.email, bucket, path },
    );
    // Distinct from 404 on purpose: FileLink shows a different message, so an admin can
    // tell "this file is missing" from "try again / escalate".
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  return NextResponse.json({ url });
}
