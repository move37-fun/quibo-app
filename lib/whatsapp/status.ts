/**
 * Pure helpers for Twilio delivery-status callbacks (app/api/twilio/status).
 *
 * An outbound row is written by the send route with whatever status the Twilio
 * API returned synchronously ("queued"), and without these callbacks it stays
 * frozen there — the inbox never shows delivered/failed, which also hides UK SMS
 * geo-permission failures (see PHASE2.md).
 *
 * Kept framework-/DB-free so it's unit-testable, like lib/whatsapp/incoming.ts.
 */

/**
 * Statuses that only ever describe an OUTBOUND message's delivery progress.
 * Used two ways: as the vocabulary of the status route, and as a reject-list in
 * mapInboundMessage so a status callback can never be recorded as an inbound
 * message. Inbound messages arrive as "received".
 * https://www.twilio.com/docs/messaging/api/message-resource#message-status-values
 */
const DELIVERY_STATUSES = new Set([
  "accepted",
  "scheduled",
  "queued",
  "sending",
  "sent",
  "delivered",
  "undelivered",
  "failed",
  "read",
  "canceled",
]);

/**
 * Whether `status` describes an outbound delivery step. Deliberately a
 * reject-list rather than an allow-list on "received": an unrecognised value
 * returns false, so an inbound message with an unexpected status is still
 * recorded (recoverable either way via the backfill) instead of silently
 * dropped. Case-insensitive.
 */
export function isDeliveryStatus(status: string | undefined | null): boolean {
  return status ? DELIVERY_STATUSES.has(status.toLowerCase()) : false;
}

/** The message this callback is about, and its new delivery status. */
export interface StatusUpdate {
  sid: string;
  status: string;
}

/**
 * Map Twilio's status-callback form params to the SID + status to write.
 * Returns null when either is missing — i.e. nothing we can act on (no SID to
 * match a row, or no status to set).
 */
export function mapStatusCallback(
  params: Record<string, string>,
): StatusUpdate | null {
  const sid = params.MessageSid || params.SmsSid || params.SmsMessageSid || "";
  // MessageStatus is the documented status-callback field; SmsStatus is the
  // legacy alias Twilio still sends alongside it.
  const status = params.MessageStatus || params.SmsStatus || "";
  if (!sid || !status) return null;
  return { sid, status };
}
