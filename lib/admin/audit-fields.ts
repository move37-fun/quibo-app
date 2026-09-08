/**
 * Pure field derivation for admin audit rows.
 *
 * Split out of lib/admin/audit.ts (which is server-only and talks to Supabase) so the
 * parts with actual logic — uuid guarding, pulling a lead id out of a storage path, and
 * the metadata redaction rule — are unit-testable. Nothing here does I/O.
 */

// Canonical 8-4-4-4-12 hex form. Deliberately not version- or variant-checked: the
// point is "will Postgres accept this in a uuid column", not "is this a v4 uuid".
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True when `value` is a string Postgres will accept in a `uuid` column.
 *
 * Load-bearing rather than defensive: a client-supplied id that reaches a uuid column
 * unvalidated fails the whole INSERT with 22P02, which for an audit write means the row
 * is silently lost. Guard before writing, not after.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * The lead id owning a private-bucket object, or null if the path isn't lead-scoped.
 *
 * Both admin buckets prefix every object with the lead id — `cis-statements` is
 * `{lead_id}/{token}/{filename}` (lib/admin/files.ts) and `bank-statements` is
 * `{lead_id}/{batch_id}/{index}-{filename}` (lib/bank-statements/store.ts). So the trail gets
 * its lead reference from the path we already have: no extra query, and no new trust
 * in a client-supplied lead id.
 *
 * Without this, every file_opened row would carry a null lead_id and be invisible on
 * the lead-detail page — the view that exists to answer "who opened this subbie's
 * statement". The uuid check means a malformed path degrades to null rather than
 * poisoning the insert.
 */
export function leadIdFromStoragePath(path: string): string | null {
  const first = path.split("/")[0]?.trim();
  return isUuid(first) ? first : null;
}

export interface SendAuditInput {
  channel: "whatsapp" | "sms";
  /** Recipient in E.164. Recorded ONLY when the message row wasn't persisted. */
  to: string;
  /** Message text — used for its length only; never copied into the row. */
  body: string;
  /** Whether the whatsapp_messages row was written. */
  persisted: boolean;
  twilioSid?: string | null;
}

/**
 * Metadata for a `message_sent` audit row, with the PII rule applied.
 *
 * The body is reduced to a character count and never stored: the text already lives in
 * whatsapp_messages, and copying it here would double the PII surface for no gain.
 *
 * The recipient is the one exception, and only when `persisted` is false. That branch
 * means Twilio delivered a real message to a real customer but the whatsapp_messages
 * insert failed — so this audit row is the *only* surviving record of the contact, and
 * a record that omits who was contacted is not much of a record. When the row did
 * persist, whatsapp_messages already holds the number, so we leave it out.
 */
export function sendAuditMetadata(
  input: SendAuditInput,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    channel: input.channel,
    length: input.body.length,
    persisted: input.persisted,
  };
  if (!input.persisted) {
    metadata.to = input.to;
    if (input.twilioSid) metadata.twilioSid = input.twilioSid;
  }
  return metadata;
}
