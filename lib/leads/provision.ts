/**
 * Give a freshly captured web lead the two things it has never had: a Supabase auth
 * account, and an upload token.
 *
 * WHY THIS EXISTS. `createCustomerAccount` had exactly one call site — the Facebook
 * lead-form intake — so a subbie who captured through the calculator got a `leads`
 * row and nothing else: no account, no durable link, and therefore no door onto the
 * upload pages. Rich, 4 Sep 2026: "doing this creates their account".
 *
 * ORDERED AFTER THE INSERT BY ITS CALLER, and that is the difference from
 * lib/lead-form/intake.ts, which creates the account BEFORE saving the lead. That
 * order is the documented cause of the residue in lib/privacy/erasure-map.ts: a save
 * failure there leaves an `auth.users` row with no `leads` row, which an erasure
 * request starting from a lead cannot find. Running strictly after a successful
 * insert means a failed capture leaves nothing behind.
 *
 * NEVER THROWS, AND NEVER SENDS MAIL. The caller returns 201 for any saved lead, so
 * this reports failure in its result rather than by raising — a lead is what the
 * campaign paid for, and losing one because GoTrue was rate-limited would be strictly
 * worse than a lead we provision by hand. Mail is deliberately not sent here: auth
 * email is capped at 30/hour project-wide and shared with /login, so a busy hour of
 * captures would lock staff out. The sign-in link is minted on demand instead —
 * app/api/upload/sign-in-link.
 */

import "server-only";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export interface ProvisionResult {
  /**
   * An auth account now exists for this address — including one that already
   * existed, which `createCustomerAccount` reports as success.
   */
  account: boolean;
  /**
   * The upload token, when one was minted. Absent when minting failed.
   *
   * ⚠️ THE TOKEN IS THE CREDENTIAL. It may be returned to the browser that just
   * captured, and must never be logged or put in audit metadata — with one carve-out
   * that would otherwise falsify the absolute from inside this very call: the
   * in-memory dev stub this function invokes DOES log it
   * (`memoryCisDocumentStore.createUploadLink` → `console.info("[cis] upload link
   * minted (stub, not persisted)")`, lib/cis-documents/store.ts). That stub only
   * exists where Supabase is unconfigured — local dev and tests — and the token it
   * prints is one it never persisted, so nothing it logs is a live credential. The
   * `SupabaseCisDocumentStore` implementation, which is what runs in staging and
   * production, logs nothing of the sort. The prohibition governs OUR code and every
   * real path; do not read the stub as licence to relax it.
   */
  token?: string;
  /**
   * The absolute `https://<base>/upload/<token>` link, when one was minted.
   *
   * ⚠️ ALSO THE CREDENTIAL, and under exactly the same prohibition as `token` above:
   * it embeds it. Surfaced since 22 Sep 2026 only because the caller now WhatsApps it,
   * and `createUploadLink` already builds it. Four places in this repo hand-build
   * `${base}/upload/${token}` from a token; returning the one the store already made
   * is what stops this becoming a fifth, each free to disagree about trailing slashes
   * and encoding.
   *
   * Absent when minting failed, and also when BASE_URL is unset (the store declines to
   * invent a localhost link for something destined for a real phone).
   */
  link?: string;
}

// Both dependency calls are individually caught: neither is documented as
// throwing, but this function's whole contract is that it never does, so each
// failure mode degrades to its own reportable result rather than aborting the
// other independent step.
export async function provisionCapturedLead(input: {
  leadId: string;
  email: string;
  name: string;
}): Promise<ProvisionResult> {
  const account = await createCustomerAccount(input.email, input.name).catch(
    () => ({ ok: false }),
  );

  // getCisDocumentStore() itself runs synchronously — it can construct a Supabase
  // client via getServiceSupabase(), whose constructor throws SYNCHRONOUSLY on a
  // malformed (not merely absent) SUPABASE_URL. A synchronous throw here happens
  // before any promise exists for `.catch()` to attach to, so it would otherwise
  // escape this function entirely and break the never-throws guarantee. A plain
  // try/catch around the call (rather than chaining `.catch()` off it) is what
  // catches both that synchronous throw and an async rejection from
  // createUploadLink.
  let minted: { ok: boolean; token?: string; link?: string };
  try {
    minted = await getCisDocumentStore().createUploadLink(input.leadId);
  } catch {
    minted = { ok: false };
  }

  return {
    account: account.ok,
    token: minted.ok ? minted.token : undefined,
    link: minted.ok ? minted.link : undefined,
  };
}
