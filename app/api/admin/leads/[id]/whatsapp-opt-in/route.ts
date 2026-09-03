/**
 * Admin-only: record or restore a lead's WhatsApp permission.
 *
 * The staff-side counterpart to the customer replying STOP (app/api/twilio/incoming).
 * It exists because until now NOTHING could change a recorded value except direct SQL:
 * an operator looking at "Declined" after the subbie says "actually, do WhatsApp me" had
 * no supported action, and neither did one told over the phone to stop.
 *
 * A DEDICATED ROUTE rather than another field on PATCH /api/admin/leads/[id]. That one
 * goes through lib/admin/lead-workflow.ts, which is pipeline status and ownership;
 * consent is not workflow, and it has a second write (the append-only consent event)
 * that has no business inside a workflow patch.
 *
 * NO ROUTE BACK TO `null`. The column is three-state and `null` means "never asked" —
 * a fact about the past that an admin cannot restore by choosing it from a menu. The
 * body therefore takes a strict boolean; `null` is a 400, not a third option.
 *
 * Gated exactly like its neighbours: the feature flag first (404 when the dashboard is
 * dark), then the admin role (403), both via requireAdminApi().
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { getAdminSupabase } from "@/lib/admin/data";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    optIn?: unknown;
  } | null;

  // Strict boolean: see the header on why `null` is refused rather than accepted as
  // "never asked".
  if (typeof body?.optIn !== "boolean") {
    return NextResponse.json({ error: "invalid_opt_in" }, { status: 400 });
  }
  const optIn = body.optIn;

  const supabase = getAdminSupabase();

  // Read the current value first: it is the `previous_state` on the consent event, and
  // it is how a no-op is told from a real change. Without it the history would record
  // re-clicks as decisions.
  const { data: lead, error: readError } = await supabase
    .from("leads")
    .select("id, mobile, whatsapp_opt_in")
    .eq("id", id)
    .maybeSingle();
  if (readError) {
    console.error("[whatsapp-opt-in] lead read failed", readError.message);
    return NextResponse.json({ error: "read_failed" }, { status: 500 });
  }
  if (!lead) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const previous = (lead as { whatsapp_opt_in: boolean | null })
    .whatsapp_opt_in;
  const mobile = (lead as { mobile: string | null }).mobile;

  // Re-picking the same value writes nothing at all — no row, no event, no audit line.
  // Same rule as the lead PATCH's `changed`: the trail records decisions, not clicks.
  if (previous === optIn) {
    return NextResponse.json({ ok: true, optIn, changed: false });
  }

  const { error: writeError } = await supabase
    .from("leads")
    .update({ whatsapp_opt_in: optIn })
    .eq("id", id);
  if (writeError) {
    console.error("[whatsapp-opt-in] write failed", writeError.message);
    return NextResponse.json({ error: "write_failed" }, { status: 500 });
  }

  // The append-only history, the same table the customer-initiated path writes to, so
  // both halves of the story are reconstructable from one place. `source: "admin"` and
  // the actor's email are what distinguish them.
  const { error: eventError } = await supabase
    .from("whatsapp_consent_events")
    .insert({
      lead_id: id,
      contact_e164: mobile ?? "",
      previous_state: previous,
      new_state: optIn,
      source: "admin",
      actor_email: profile.email,
      message_sid: null,
    });
  if (eventError) {
    // Logged, not fatal: the permission has already changed, and refusing the request
    // now would leave the caller believing it had not.
    console.error(
      "[whatsapp-opt-in] consent event insert failed",
      eventError.message,
    );
  }

  // Best-effort, like the other non-credential admin mutations: this hands back no
  // credential and discloses nothing, so a logging blip must not undo a staff decision.
  await logAdminAction({
    action: "whatsapp_opt_in_changed",
    actor: profile,
    subjectType: "lead",
    subjectId: id,
    leadId: id,
    metadata: { from: previous, to: optIn },
  });

  return NextResponse.json({ ok: true, optIn, changed: true });
}
