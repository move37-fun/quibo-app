/**
 * Phone helpers for matching Twilio messages to leads. Pure + framework-agnostic
 * so the backfill's matching logic is unit-testable without a DB or the API.
 *
 * Twilio addresses WhatsApp numbers as "whatsapp:+447…"; SMS as bare "+447…".
 * Lead mobiles (leads.mobile) are free-text UK numbers ("07…", "+44 7…", with
 * spaces). We normalise both to E.164 so they compare directly.
 */

import { parsePhoneNumberFromString } from "libphonenumber-js";

/** Strip Twilio's channel prefix ("whatsapp:") if present. */
export function stripChannelPrefix(raw: string): string {
  return raw.replace(/^whatsapp:/i, "").trim();
}

/**
 * Normalise a phone number to E.164 (e.g. "+447700900123"), defaulting bare
 * national numbers to the UK. Returns null if it can't be parsed as a valid
 * number — callers treat null as "no match".
 */
export function normalizeE164(
  raw: string | null | undefined,
  defaultCountry: "GB" = "GB",
): string | null {
  if (!raw) return null;
  const cleaned = stripChannelPrefix(String(raw));
  if (!cleaned) return null;
  const parsed = parsePhoneNumberFromString(cleaned, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/**
 * The customer's number on a message, by direction: inbound messages come FROM
 * the customer; outbound go TO them. Returns the normalised E.164, or null.
 */
export function customerNumber(
  direction: "inbound" | "outbound",
  fromNumber: string | null | undefined,
  toNumber: string | null | undefined,
): string | null {
  return normalizeE164(direction === "inbound" ? fromNumber : toNumber);
}
