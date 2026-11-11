/** Meta callbacks are authenticated with the app secret, independently of admin sessions. */
import { z } from "zod";
import { normalizeE164 } from "@/lib/admin/phone";
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";
import { applyOptOutKeyword } from "@/lib/whatsapp/apply-opt-out";
import { verifyMetaSignature } from "@/lib/whatsapp/meta";
import { copyMetaMedia, supportedMediaMime } from "@/lib/whatsapp/meta-media";
import { classifyOptOutKeyword } from "@/lib/whatsapp/opt-out";
import {
  metaRecipientAllowed,
  whatsappProvider,
} from "@/lib/whatsapp/provider";
import { sendWhatsAppMessage } from "@/lib/whatsapp/send";

/** Every non-document media type Meta sends shares this shape; none carries a filename. */
const mediaPayload = z
  .object({
    id: z.string().regex(/^\d+$/).optional(),
    mime_type: z.string().optional(),
  })
  .optional();

const envelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            messaging_product: z.literal("whatsapp"),
            metadata: z.object({ phone_number_id: z.string() }),
            messages: z
              .array(
                z.object({
                  id: z.string().startsWith("wamid."),
                  from: z.string().regex(/^[1-9]\d{6,14}$/),
                  timestamp: z.string().regex(/^\d{1,12}$/),
                  type: z.string(),
                  text: z.object({ body: z.string().max(4096) }).optional(),
                  document: z
                    .object({
                      id: z.string().regex(/^\d+$/).optional(),
                      filename: z.string().optional(),
                      mime_type: z.string().optional(),
                    })
                    .optional(),
                  // Images carry no filename, which is why `media_filename` stays null for
                  // them and the admin thread falls back to a generic label.
                  image: mediaPayload,
                  // Parsed only so their media id and type can be RECORDED. Nothing here is
                  // downloaded; the MIME whitelist in meta-media.ts refuses them.
                  audio: mediaPayload,
                  video: mediaPayload,
                  sticker: mediaPayload,
                }),
              )
              .optional(),
            statuses: z
              .array(
                z.object({
                  id: z.string().startsWith("wamid."),
                  recipient_id: z.string().regex(/^[1-9]\d{6,14}$/),
                  status: z.string(),
                  errors: z
                    .array(z.object({ code: z.number().int() }))
                    .optional(),
                }),
              )
              .optional(),
          }),
        }),
      ),
    }),
  ),
});

const predecessors: Record<string, string[]> = {
  sent: ["accepted", "queued", "sending"],
  delivered: ["accepted", "queued", "sending", "sent"],
  read: ["accepted", "queued", "sending", "sent", "delivered"],
  failed: ["accepted", "queued", "sending", "sent"],
};

/** Meta's initial endpoint verification is distinct from POST signature verification. */
export async function GET(request: Request): Promise<Response> {
  if (whatsappProvider() !== "meta") return new Response(null, { status: 404 });
  const params = new URL(request.url).searchParams;
  const token = readEnv("META_WHATSAPP_VERIFY_TOKEN");
  const challenge = params.get("hub.challenge");
  if (
    !token ||
    params.get("hub.mode") !== "subscribe" ||
    params.get("hub.verify_token") !== token ||
    !challenge ||
    !/^\d{1,100}$/.test(challenge)
  )
    return new Response(null, { status: 403 });
  return new Response(challenge, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  if (whatsappProvider() !== "meta") return new Response(null, { status: 404 });
  const secret = readEnv("META_WHATSAPP_APP_SECRET");
  if (!secret) return new Response(null, { status: 503 });
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > 1024 * 1024) return new Response(null, { status: 413 });
  if (
    !(await verifyMetaSignature(
      raw,
      request.headers.get("x-hub-signature-256"),
      secret,
    ))
  )
    return new Response(null, { status: 403 });
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = envelope.safeParse(json);
  if (!parsed.success) return new Response(null, { status: 400 });
  try {
    for (const entry of parsed.data.entry) {
      if (entry.id !== readEnv("META_WHATSAPP_BUSINESS_ACCOUNT_ID")) continue;
      for (const change of entry.changes) {
        if (
          change.field !== "messages" ||
          change.value.metadata.phone_number_id !==
            readEnv("META_WHATSAPP_PHONE_NUMBER_ID")
        )
          continue;
        const client = getServiceSupabase();
        if (!client) return new Response(null, { status: 503 });
        for (const status of change.value.statuses ?? []) {
          const allowed = predecessors[status.status];
          if (!allowed || !metaRecipientAllowed(`+${status.recipient_id}`))
            continue;
          if (status.status === "failed") {
            // Provider descriptions can contain personal data. Keep numeric codes only.
            console.error({
              event: "meta_message_delivery_failed",
              codes: status.errors?.map((error) => error.code) ?? [],
            });
          }
          // Conditional updates prevent a delayed 'sent' receipt overwriting 'read'.
          const { data: updated, error } = await client
            .from("whatsapp_messages")
            .update({ status: status.status })
            .eq("twilio_sid", `meta:${status.id}`)
            .eq("channel", "whatsapp")
            .eq("direction", "outbound")
            .in("status", allowed)
            .select("id");
          if (!error && !updated?.length) {
            // A receipt can beat the caller's history insert. Retry absent IDs;
            // already-terminal rows need no update and can be acknowledged.
            const found = await client
              .from("whatsapp_messages")
              .select("id")
              .eq("twilio_sid", `meta:${status.id}`)
              .maybeSingle();
            if (found.error || !found.data)
              throw new Error("receipt arrived before message");
          }
          if (error) throw new Error("status write failed");
        }
        for (const message of change.value.messages ?? []) {
          const contact = `+${message.from}`;
          const from = readEnv("META_WHATSAPP_FROM");
          const timestamp = Number(message.timestamp) * 1000;
          if (
            !metaRecipientAllowed(contact) ||
            !from ||
            timestamp > Date.now() ||
            !Number.isFinite(new Date(timestamp).getTime())
          )
            continue;
          const id = `meta:${message.id}`;
          const { data: existing, error: readError } = await client
            .from("whatsapp_messages")
            .select("id,status,media_state")
            .eq("twilio_sid", id)
            .maybeSingle();
          if (readError) throw new Error("message lookup failed");
          if (existing?.status === "received") continue;
          const { data: leads, error: leadError } = await client
            .from("leads")
            .select("id, mobile");
          if (leadError) throw new Error("lead lookup failed");
          const leadId =
            leads?.find(
              (lead: { mobile: string | null }) =>
                normalizeE164(lead.mobile) === contact,
            )?.id ?? null;
          const body =
            message.type === "text"
              ? (message.text?.body ?? "")
              : `[WhatsApp ${message.type.replace(/[^a-z_]/gi, "")}]`;
          // Preserve the provider timestamp on retries. A delayed webhook cannot reopen the reply window.
          // Every media type is recorded, not just the ones we copy. Holding the media id for
          // an uncopyable type is what makes it recoverable from Meta's Graph API, which keeps
          // media for about 30 days; discarding it loses the file permanently at receipt.
          const media =
            message.document ??
            message.image ??
            message.audio ??
            message.video ??
            message.sticker ??
            null;
          const isMedia = media !== null;
          const claimedMime = media?.mime_type ?? null;
          const { error } = await client.from("whatsapp_messages").upsert(
            {
              twilio_sid: id,
              lead_id: leadId,
              direction: "inbound",
              channel: "whatsapp",
              from_number: contact,
              to_number: from,
              body,
              status: "receiving",
              sent_at: new Date(timestamp).toISOString(),
              ...(isMedia
                ? {
                    media_id: media.id ?? null,
                    // Only documents carry a filename; images and the rest have none.
                    media_filename:
                      message.document?.filename?.slice(0, 255) ?? null,
                    // Meta's CLAIM, unverified. A successful copy overwrites it with the type
                    // the Graph API actually reported, so a `ready` row is always verified.
                    media_mime_type: claimedMime,
                    media_state: "pending",
                  }
                : {}),
            },
            { onConflict: "twilio_sid", ignoreDuplicates: true },
          );
          if (error) throw new Error("message write failed");
          if (isMedia) {
            // Resolve the canonical row after an ignore-duplicate insert, so two webhook
            // deliveries always write the same private object and update the same row.
            const found = await client
              .from("whatsapp_messages")
              .select("id,status,media_state")
              .eq("twilio_sid", id)
              .maybeSingle();
            if (found.error || !found.data?.id)
              throw new Error("media message lookup failed");
            if (found.data.status === "received") continue;
            try {
              const mediaId = media.id;
              // Skip the download entirely when Meta's own claimed type is one we never
              // store. Audio and video always declare a type, so this spares two Graph
              // round trips and any chance of pulling a large file we would discard.
              // An ABSENT claim still attempts the copy, as it always has, because the
              // Graph API's reported type is the authority.
              const worthFetching =
                !claimedMime || supportedMediaMime(claimedMime);
              const copied =
                mediaId && worthFetching
                  ? await copyMetaMedia(client, {
                      mediaId,
                      messageId: found.data.id,
                      claimedMimeType: claimedMime ?? "",
                    })
                  : {
                      unavailable: true as const,
                      reason: "unsupported" as const,
                    };
              const update =
                "unavailable" in copied
                  ? {
                      media_state: "unavailable",
                      status: "received",
                      media_storage_path: null,
                    }
                  : {
                      media_state: "ready",
                      media_storage_path: copied.storagePath,
                      media_mime_type: copied.mimeType,
                      status: "received",
                    };
              const { error: finishError } = await client
                .from("whatsapp_messages")
                .update(update)
                .eq("twilio_sid", id)
                .eq("status", "receiving")
                .select("id");
              if (finishError) throw new Error("media completion failed");
              if ("unavailable" in copied)
                console.error({
                  event: "meta_media_unavailable",
                  reason: copied.reason,
                  type: message.type,
                });
            } catch {
              // Keep the message retryable, but show a truthful state if Meta stops retrying.
              // A concurrent successful delivery has status received and cannot be downgraded.
              const { error: failureError } = await client
                .from("whatsapp_messages")
                .update({ media_state: "unavailable" })
                .eq("twilio_sid", id)
                .eq("status", "receiving")
                .select("id");
              if (failureError)
                throw new Error("media failure state write failed");
              throw new Error("media transfer failed");
            }
            continue;
          }
          const keyword = classifyOptOutKeyword(body);
          if (keyword) {
            const applied = await applyOptOutKeyword(
              client,
              keyword,
              contact,
              id,
            );
            if (applied.writeFailed) throw new Error("consent write failed");
          }
          // 'receiving' is retryable if the consent write fails; completed retries are skipped above.
          const { data: finished, error: finishError } = await client
            .from("whatsapp_messages")
            .update({ status: "received" })
            .eq("twilio_sid", id)
            .eq("status", "receiving")
            .select("id");
          if (finishError) throw new Error("message completion failed");
          // The conditional completion claims one acknowledgement across concurrent retries.
          // A failed acknowledgement is best-effort; never retry a successful STOP for it.
          if (keyword && finished?.length) {
            const confirmation =
              keyword === "stop"
                ? "You're unsubscribed from Quibo WhatsApp messages. We won't message you here again. Reply START if you change your mind, or email hello@quibo.co.uk."
                : "You're subscribed to Quibo WhatsApp messages again. Reply STOP at any time.";
            const sent = await sendWhatsAppMessage(contact, confirmation);
            if (sent.ok)
              await client.from("whatsapp_messages").insert({
                direction: "outbound",
                channel: "whatsapp",
                from_number: from,
                to_number: contact,
                body: sent.body ?? confirmation,
                twilio_sid: sent.sid,
                status: sent.status ?? "accepted",
                lead_id: leadId,
                sent_at: new Date().toISOString(),
              });
          }
        }
      }
    }
    return new Response(null, { status: 200 });
  } catch {
    console.error("[meta-whatsapp] webhook persistence failed");
    return new Response(null, { status: 500 });
  }
}
