/**
 * The parts of the WhatsApp template model that BOTH sides need.
 *
 * Split out of lib/whatsapp/templates.ts because that module is `server-only` (it holds
 * the Twilio credentials and the fetch), while the admin template picker is a client
 * component that needs the same type and the same placeholder substitution to preview
 * a message before sending it. Without this split the substitution would exist twice —
 * once to preview, once as the server's stored-body fallback — and the two copies would
 * drift, which is exactly how a customer ends up seeing something other than what the
 * operator was shown.
 *
 * Pure: no I/O, no credentials, no framework. Safe on either side of the boundary.
 */

/** A template this app is willing to send, with its body already extracted. */
export interface WhatsAppTemplate {
  /** Twilio Content SID (HX…) — the only thing the send actually needs. */
  sid: string;
  /** Twilio's friendly_name. NOT unique: the account holds two `first20_refund_followup`. */
  name: string;
  /** e.g. "en_GB". Shown so an operator can tell two localisations apart. */
  language: string;
  /** The twilio/text body, still carrying its {{n}} placeholders. */
  body: string;
  /**
   * Declared variables, keyed by placeholder name, valued with Twilio's sample.
   * Rendered as one labelled input per variable — never assumed to be a name. The live
   * account holds a template whose variables are `order_number` and `time`, so treating
   * "{{1}}" as "the customer's first name" everywhere would put a name in a field that
   * means something else entirely.
   */
  variables: Record<string, string>;
}

/**
 * Substitute `{{n}}` placeholders in a template body with their values.
 *
 * Used for the operator's PREVIEW, and on the server as the fallback body stored when
 * Twilio's response omits its own rendering. An unmatched placeholder is left as-is
 * rather than blanked, so a missing value is visible in both the preview and the record
 * instead of silently vanishing.
 */
export function renderTemplateBody(
  body: string,
  variables: Record<string, string>,
): string {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, key: string) =>
    key in variables ? variables[key] : whole,
  );
}
