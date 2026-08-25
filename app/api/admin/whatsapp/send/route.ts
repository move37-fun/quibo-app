/**
 * Admin-only: send a WhatsApp or SMS reply via Twilio. Guarded by requireAdminApi.
 * On success the outbound row is inserted with its channel so the thread updates
 * immediately.
 *
 * TWO KINDS OF MESSAGE, and the 24h window separates them. Free-form WhatsApp text is
 * deliverable only within 24 hours of the customer's last inbound message. An APPROVED
 * TEMPLATE (`contentSid`) is deliverable in or out of that window — which is what makes
 * a day-2 or day-3 nudge possible, and why the window guard tests `!isTemplate`. SMS has
 * no window at all, and templates do not exist over SMS.
 *
 * The template's sid is re-validated against Twilio's approved list on every request
 * rather than trusted from the body: see the comment at that check for why an
 * admin-authenticated caller naming its own sid is not good enough.
 *
 * Every exit after the guards writes an audit row, because this is the only place the
 * app speaks to a customer as a named member of staff: the window refusal is `denied`,
 * a Twilio rejection is `failed`, and a send is `success`. The row is what attributes an
 * outbound message to a person — whatsapp_messages has no author column.
 *
 * The `persisted: false` branch is the single most important row in the whole trail:
 * Twilio delivered a real message to a real customer and the whatsapp_messages insert
 * failed, so the audit row is the ONLY surviving evidence of the contact. That is the one
 * case where the recipient's number belongs in metadata (see sendAuditMetadata).
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid, sendAuditMetadata } from "@/lib/admin/audit-fields";
import { getAdminSupabase } from "@/lib/admin/data";
import { normalizeE164 } from "@/lib/admin/phone";
import {
  getAllMessages,
  isWindowOpen,
  threadFor,
} from "@/lib/whatsapp/conversations";
import {
  type WhatsAppOptInState,
  whatsAppSendAllowed,
} from "@/lib/whatsapp/opt-in";
import {
  senderE164,
  sendSmsMessage,
  sendWhatsAppMessage,
  sendWhatsAppTemplate,
  smsSenderE164,
} from "@/lib/whatsapp/send";
import {
  fetchSendableTemplates,
  renderTemplateBody,
} from "@/lib/whatsapp/templates";

/**
 * The result of resolving a lead's WhatsApp opt-in state — enough for both the decision
 * and the audit trail, which need different things from the same lookup.
 */
interface OptInLookup {
  /** The three-state value fed to `whatsAppSendAllowed` — see WhatsAppOptInState. */
  state: WhatsAppOptInState;
  /**
   * The id of the row `state` actually came from, or `null` when nothing matched (or the
   * query failed). Exists so a denial can be audited against the lead that really
   * declined rather than the request body's `leadId` — which can be `null` (a
   * number-only match) or point at a lead that no longer exists (a stale id) — see the
   * call site.
   */
  matchedLeadId: string | null;
  /**
   * True when the Supabase query itself failed. This is a DIFFERENT fact from
   * `matches.length === 0`: a failure means "we don't know", not "no record on file",
   * and the caller still fails open on it (see the module doc on WhatsAppOptInState —
   * refusing every send on a transient blip would make the admin inbox unusable). The
   * flag exists so the audit trail can distinguish "checked, and allowed" from
   * "couldn't check" instead of the two looking identical.
   */
  lookupFailed: boolean;
}

/**
 * Resolves a lead's WhatsApp opt-in state for the consent gate below.
 *
 * ONE unfiltered select serves both lookups. `leads.mobile` is free text ("07…",
 * "+44 7…", with spaces), so there is no SQL predicate that would match it reliably —
 * normalising in code is the same rule the inbound webhook already uses
 * (app/api/twilio/incoming/route.ts). Volume is tiny (tens of leads), so a full select is
 * fine today. If `leads` ever grows enough to need indexing this: do NOT give the id
 * path its own solo `.eq("id", …)` query — under the decline-wins rule below that is
 * *exactly* the resolution commit db80323 closed as a bypass (a lookup that only checks
 * id returns "no record" and allows, even when the SAME PHONE NUMBER has a declined row
 * on file). The correct future shape is two indexed queries — one by id, one by a
 * normalised-phone column — unioned in code with the same decline-wins merge as today.
 * The actual blocker on pushing either query into SQL is that `leads.mobile` has no
 * normalised column to index against; that needs its own migration + backfill first.
 *
 * MATCHES ON BOTH KEYS, NEVER JUST ONE. An earlier version of this function preferred
 * `leadId` and stopped looking the moment it had an answer — so a stale, deleted, or
 * duplicate lead id that matched no row returned `undefined` (allow) even when a
 * DIFFERENT row for the same phone number was on file as declined. That is a live bypass
 * of the one rule this module exists to enforce, so every row matching EITHER the id OR
 * the normalised number is collected, and a decline on ANY of them wins — see below.
 */
async function whatsAppOptInFor(
  leadId: string | null,
  contact: string,
): Promise<OptInLookup> {
  const e164 = normalizeE164(contact);
  const { data, error } = await getAdminSupabase()
    .from("leads")
    .select("id, mobile, whatsapp_opt_in");
  if (error) {
    // A failed query is not a lookup miss — see `lookupFailed` above. Logged the same
    // way other Supabase failures are logged in this repo (e.g. lib/bank-statements).
    console.error("[whatsapp-opt-in] leads lookup failed", error.message);
    return { state: undefined, matchedLeadId: null, lookupFailed: true };
  }
  const rows = (data ?? []) as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  }[];
  const matches = rows.filter(
    (lead) =>
      (leadId !== null && lead.id === leadId) ||
      (e164 !== null && normalizeE164(lead.mobile) === e164),
  );
  if (matches.length === 0) {
    // No row on either key: undefined, meaning "no record either way" — never a refusal.
    return { state: undefined, matchedLeadId: null, lookupFailed: false };
  }
  // A DECLINE ON ANY MATCHED ROW WINS, even if a different matched row disagrees. The
  // two failure modes are not symmetric: wrongly refusing costs a blocked message staff
  // can see in the UI and the audit trail and can escalate, while wrongly sending to
  // someone who declined is an unrecoverable compliance breach. When the id and the
  // number point at different answers, the safer one wins.
  const declined = matches.find((lead) => lead.whatsapp_opt_in === false);
  if (declined) {
    return { state: false, matchedLeadId: declined.id, lookupFailed: false };
  }
  // No decline on record. Prefer the id-matched row — `leadId` is the caller's stated
  // intent (the admin UI always supplies it) — so the returned row still reads as that
  // specific lead's rather than whichever matched row happened first.
  //
  // NOTE: this preference is currently INERT for the *decision* — once we're past the
  // decline check above, `state` can only be `true` or `null`, and `whatsAppSendAllowed`
  // allows both identically, so byId vs matches[0] never changes what the caller does.
  // It is kept as future-proofing for the day something other than a bare allow/refuse
  // reads this value (e.g. surfacing "opted in" vs "never asked" differently in the UI),
  // so don't go hunting for behaviour it doesn't currently have.
  const byId =
    leadId !== null ? matches.find((lead) => lead.id === leadId) : undefined;
  const chosen = byId ?? matches[0];
  return {
    state: chosen.whatsapp_opt_in ?? null,
    matchedLeadId: chosen.id,
    lookupFailed: false,
  };
}

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    to?: unknown;
    body?: unknown;
    leadId?: unknown;
    channel?: unknown;
    contentSid?: unknown;
    variables?: unknown;
  } | null;
  const to = typeof body?.to === "string" ? body.to.trim() : "";
  const text = typeof body?.body === "string" ? body.body.trim() : "";
  // A `contentSid` turns this into a TEMPLATE send, which is the one kind of message
  // deliverable outside the 24h window. Presence of the field is the discriminator.
  const contentSid =
    typeof body?.contentSid === "string" ? body.contentSid.trim() : "";
  const isTemplate = contentSid.length > 0;
  // Coerce every value to a string: Twilio's ContentVariables is a JSON object of
  // strings, and a number or null here would render as "[object Object]"-shaped junk
  // in a message a customer reads.
  const variables: Record<string, string> = {};
  if (
    body?.variables &&
    typeof body.variables === "object" &&
    !Array.isArray(body.variables)
  ) {
    for (const [k, v] of Object.entries(
      body.variables as Record<string, unknown>,
    )) {
      variables[k] = String(v ?? "");
    }
  }
  // Must be uuid-shaped, not merely a string: this reaches two `uuid` columns, and a
  // malformed value would fail the whole INSERT with 22P02 — silently costing us the
  // message row here and the audit row below. Anything unparseable degrades to null.
  const leadId = isUuid(body?.leadId) ? body.leadId : null;
  // Channel defaults to WhatsApp for backwards compatibility.
  const channel = body?.channel === "sms" ? "sms" : "whatsapp";
  const contact = to.replace(/^whatsapp:/i, "");

  if (!/^\+\d{6,15}$/.test(contact)) {
    return NextResponse.json({ error: "invalid_to" }, { status: 400 });
  }
  // Templates are a WhatsApp construct; there is no such thing over SMS.
  if (isTemplate && channel === "sms") {
    return NextResponse.json(
      { error: "template_sms_unsupported" },
      { status: 400 },
    );
  }
  // A template carries its own wording, so an empty `body` is expected there.
  if (!isTemplate && !text) {
    return NextResponse.json({ error: "empty_body" }, { status: 400 });
  }

  // RE-VALIDATE THE TEMPLATE SERVER-SIDE, never trusting the sid from the body. Same
  // reasoning as /api/dashboard/authorise re-deriving its flags rather than accepting a
  // boolean: an admin-authenticated caller could otherwise POST any HX sid, including a
  // MARKETING template that fetchSendableTemplates deliberately excludes. The fetched
  // record is also what supplies the body used for the render fallback below.
  let template: { sid: string; name: string; body: string } | null = null;
  if (isTemplate) {
    const listed = await fetchSendableTemplates();
    if (!listed.ok) {
      return NextResponse.json({ error: listed.error }, { status: 502 });
    }
    template = listed.templates.find((t) => t.sid === contentSid) ?? null;
    if (!template) {
      // Audited as a denial, like the window refusal: an attempt to send something
      // outside the approved set is exactly what someone would want to see later.
      await logAdminAction({
        action: "message_sent",
        actor: profile,
        subjectType: "message",
        leadId,
        outcome: "denied",
        metadata: { channel, reason: "template_not_sendable", contentSid },
      });
      return NextResponse.json(
        { error: "template_not_sendable" },
        { status: 400 },
      );
    }
  }

  // Set inside the consent gate below when the opt-in lookup's Supabase query itself
  // failed (fails open — see OptInLookup.lookupFailed). Threaded through to the
  // successful-send audit metadata so the trail can tell "checked, allowed" apart from
  // "couldn't check"; stays false for SMS, which never runs the lookup.
  let optInLookupFailed = false;

  // CONSENT GATE — WhatsApp only, and templates included. A template is deliverable
  // outside the 24h window, which is exactly the nudge a declined lead must not receive,
  // so gating only free-form text would leave the rule bypassable by the message that
  // matters most.
  //
  // NOT applied to SMS, deliberately: the main consent statement already covers "phone,
  // text or email", so refusing a text on the strength of a WhatsApp answer would
  // withdraw a consent the subbie never withdrew.
  if (channel === "whatsapp") {
    // normalizeE164 can reject a syntactically plausible number as invalid (e.g. Ofcom's
    // reserved 07700 900xxx "drama" range — see lib/admin/phone.test.ts) and return
    // null. When that happens the phone-number fallback inside whatsAppOptInFor silently
    // drops out and only the leadId path can still refuse a decline. The admin UI always
    // supplies a leadId, so this is theoretical today — but it is the one input shape
    // where the guard quietly weakens.
    const lookup = await whatsAppOptInFor(leadId, contact);
    optInLookupFailed = lookup.lookupFailed;
    const decision = whatsAppSendAllowed(lookup.state);
    if (!decision.allowed) {
      // Audited as a denial, like the window refusal above: a message we chose NOT to
      // send is exactly what someone will later need to find. Attributed to the row that
      // actually carried the decline (`lookup.matchedLeadId`), falling back to the
      // body's `leadId` — the matched row is unattributable to the caller's `leadId`
      // whenever it's null (a number-only match) or stale (an id matching no row, the
      // bypass db80323 closed), and a denial is exactly the case with no
      // whatsapp_messages row to carry the identity instead.
      await logAdminAction({
        action: "message_sent",
        actor: profile,
        subjectType: "message",
        leadId: lookup.matchedLeadId ?? leadId,
        outcome: "denied",
        metadata: { channel, reason: decision.reason },
      });
      return NextResponse.json({ error: decision.reason }, { status: 403 });
    }
  }

  // 24h window guard — FREE-FORM WhatsApp only. A template is deliverable in or out of
  // the window, which is the entire reason the template path exists; SMS has no
  // customer-service window at all. So the guard's real subject was always free-form
  // text, and this condition now says so.
  if (channel === "whatsapp" && !isTemplate) {
    const thread = threadFor(await getAllMessages(), contact);
    if (!isWindowOpen(thread, Date.now())) {
      // Worth recording: a blocked reply is why a subbie went unanswered.
      await logAdminAction({
        action: "message_sent",
        actor: profile,
        subjectType: "message",
        leadId,
        outcome: "denied",
        metadata: { channel, reason: "outside_24h_window" },
      });
      return NextResponse.json(
        {
          error:
            "Outside the 24h window — a free-form reply can't be delivered; send an approved template instead.",
        },
        { status: 409 },
      );
    }
  }

  const result = isTemplate
    ? await sendWhatsAppTemplate(contact, contentSid, variables)
    : channel === "sms"
      ? await sendSmsMessage(contact, text)
      : await sendWhatsAppMessage(contact, text);
  if (!result.ok) {
    await logAdminAction({
      action: "message_sent",
      actor: profile,
      subjectType: "message",
      leadId,
      outcome: "failed",
      metadata: { channel, reason: result.error ?? "send_failed" },
    });
    return NextResponse.json(
      { error: result.error ?? "send_failed" },
      { status: 502 },
    );
  }

  const sentAt = new Date().toISOString();
  // WHAT WE ACTUALLY SAID TO THE CUSTOMER, and the reason the template path needed no
  // migration: Twilio renders the template and returns the final text, so it lands in
  // the same nullable `body` column as free-form text and the thread reads normally.
  // renderTemplateBody is only the fallback for a response that omits it — this column
  // must never be null for a message a real person received.
  const storedBody = isTemplate
    ? (result.body ?? renderTemplateBody(template?.body ?? "", variables))
    : text;
  const { data, error } = await getAdminSupabase()
    .from("whatsapp_messages")
    .insert({
      lead_id: leadId,
      direction: "outbound",
      channel,
      from_number: channel === "sms" ? smsSenderE164() : senderE164(),
      to_number: contact,
      body: storedBody,
      twilio_sid: result.sid ?? null,
      status: result.status ?? "queued",
      sent_at: sentAt,
    })
    .select(
      "id, direction, channel, from_number, to_number, body, status, sent_at",
    )
    .single();

  // The send itself succeeded either way — `outcome` describes the send, not the insert,
  // and `metadata.persisted` records whether the message row survived. Subject is the
  // message row when we have one, else the Twilio SID, so the row always points at
  // something that identifies the message.
  const persisted = !error;
  const recorded = await logAdminAction({
    action: "message_sent",
    actor: profile,
    subjectType: "message",
    subjectId: persisted ? String(data?.id) : (result.sid ?? null),
    leadId,
    metadata: {
      ...sendAuditMetadata({
        channel,
        to: contact,
        // The body that actually went out, so `length` describes the real message
        // rather than an empty string on every template send.
        body: storedBody,
        persisted,
        twilioSid: result.sid ?? null,
      }),
      // Records that the opt-in check couldn't run (Supabase query failed) even though
      // the send went ahead — see the `optInLookupFailed` declaration above. Omitted
      // rather than `false` on the common path, so it doesn't clutter every ordinary row.
      ...(optInLookupFailed ? { optInLookupFailed: true } : {}),
      // WHICH template, recorded because sendAuditMetadata deliberately stores only the
      // body's LENGTH and not its text. Without the name and sid, a template send would
      // be indistinguishable from any other message in the trail — and the template's
      // wording lives in Twilio's Console, where no PR reviews a change to it, so the
      // identity of what was sent is the only durable pointer back to the copy.
      ...(isTemplate
        ? { templateSid: contentSid, templateName: template?.name ?? null }
        : {}),
    },
  });

  if (error) {
    // The message DID send; we just couldn't persist the row. Report so the UI can refresh.
    if (!recorded) {
      // Both writes failed: a customer was contacted and nothing in the database says
      // so. The Worker log is the last resort.
      console.error(
        "[audit] message sent but neither the message row nor the audit row persisted",
        { actor: profile.email, contact, sid: result.sid, channel },
      );
    }
    return NextResponse.json(
      { ok: true, persisted: false, sid: result.sid, sentAt },
      { status: 200 },
    );
  }
  return NextResponse.json({ ok: true, persisted: true, message: data });
}
