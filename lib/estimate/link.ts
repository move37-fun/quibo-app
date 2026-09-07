/**
 * The absolute link to a subbie's prefilled estimate.
 *
 * Built from the token `createUploadLink` already minted, never from a token of its
 * own. Revocation is defined as closing every door a token opens, so a separately
 * minted estimate token would be a door revocation does not close — and nothing
 * dedupes unspent tokens, so it would also double the count of live credentials per
 * lead. Same token, second path.
 *
 * ⚠️ THE LINK IS A CREDENTIAL, exactly like the upload link it is built beside: it
 * opens a page stating what this subbie earns. It must not be logged, and must not
 * reach audit metadata — those rows carry the lifetime and the origin and nothing
 * else, for the reason `CreateLinkResult.token` spells out.
 */

import { readEnv } from "@/lib/env";

/**
 * `https://<base>/estimate/<token>`, or null when BASE_URL is unset.
 *
 * NO LOCALHOST FALLBACK, matching `SupabaseCisDocumentStore.createUploadLink` and
 * for the same reason: this link is sent over WhatsApp to a real phone, and a
 * localhost URL delivered to a subbie is worse than no message at all. The stub
 * store's fallback exists only so a dev session has something clickable.
 *
 * A caller that gets null has already succeeded in minting an upload link (which
 * fails first, on the same missing variable), so in practice this is unreachable in
 * a configured environment — it returns null rather than throwing so an unattended
 * intake degrades to the link it does have instead of losing a captured lead.
 */
export function estimateLinkFor(token: string): string | null {
  if (!token || token.trim().length === 0) return null;
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!base) return null;
  return `${base}/estimate/${token}`;
}
