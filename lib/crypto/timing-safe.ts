/**
 * Constant-time string comparison for bearer secrets.
 *
 * ONE COPY, DELIBERATELY. This routine was duplicated in four files
 * (lib/whatsapp/incoming.ts, app/api/bank-feed/link, app/api/cis-documents/link,
 * app/api/leads/from-lead-form) before the statement pipeline needed a fifth caller.
 * Five copies of a credential comparison is five places for one to drift into an
 * early-return `===`, which is the whole thing this exists to avoid.
 *
 * Length inequality returns false immediately rather than throwing: the secrets we
 * compare are fixed-length, so length is not the secret, and a throw would turn a
 * malformed Authorization header into a 500 instead of a 401.
 *
 * Body reproduced verbatim from the four call sites (not the reference draft that
 * proposed this extraction) — moving a credential comparison is not licence to
 * "improve" it.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
