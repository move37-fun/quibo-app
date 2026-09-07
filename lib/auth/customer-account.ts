/**
 * Create a customer's Supabase auth account at capture, ahead of the subbie ever
 * meeting a signup form.
 *
 * TWO CALLERS, BOTH BEFORE ANY SIGNUP FORM (the second added 7 Sep 2026):
 *   1. lib/lead-form/intake.ts — the Facebook lead-form path, which creates the
 *      account BEFORE saving the lead. That order is the documented cause of the
 *      orphan-`auth.users` residue in lib/privacy/erasure-map.ts.
 *   2. lib/leads/provision.ts — the calculator's own web capture, called from
 *      app/api/leads STRICTLY AFTER a successful insert, and best-effort: it never
 *      throws, and a saved lead is a 201 whether or not this succeeded.
 *
 * WHY UP FRONT. Neither path visits /signup — a Facebook lead-form submission
 * cannot, and a web capture has already typed the address into our own form — so
 * waiting for that step meant nobody got an account. Pre-creating one here is what
 * lets the on-demand one-tap sign-in link work (app/api/upload/sign-in-link, whose
 * `shouldCreateUser: false` depends on this having run), and it guarantees the
 * account email matches the address on the `leads` row exactly (no typo, no
 * mismatch against findAdoptableCases).
 *
 * `email_confirm: true`, AND WHAT THAT DOES NOT MEAN. It suppresses the
 * confirmation mail, nothing more: NO mail is sent from here on either path — the
 * sign-in link is minted on demand later. Sending a magic link now would be
 * useless anyway, since it expires in about an hour and subbies reply in days.
 * ⚠️ It is NOT a claim that the address has been proved. It never was for Meta's
 * form, and it plainly is not for a web capture, where the subbie typed the
 * address into our own form and we have sent nothing to it. The address becomes
 * proved only when someone clicks a sign-in link and a session is minted — which
 * is why docs/signup-gate-position.md annotates the capture step "(email NEVER
 * verified)". Nothing in the app reads `email_confirmed_at`, so the flag is
 * currently load-bearing only in suppressing that mail; if anything ever starts
 * treating it as proof of ownership, THIS is the line that has to change first.
 *
 * `getServiceSupabase()` — not lib/admin/data.ts's `getAdminSupabase()` — on
 * purpose: neither caller is a staff session behind an already-checked admin gate.
 * One is an unattended webhook, the other a public capture route. So a missing
 * environment must be a reportable `not_configured` reason rather than a thrown
 * exception that kills the intake or the capture.
 */

import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface CreateCustomerAccountResult {
  ok: boolean;
  userId?: string;
  reason?: "exists" | "not_configured" | "failed";
}

/**
 * Create the auth account for `email`/`name`, or recognise it already exists.
 *
 * An already-existing account is a SUCCESS, not an error, and with two callers it
 * is now the ORDINARY case rather than an edge: the same person can fill the
 * Facebook form twice, capture through the calculator twice, or do one and then the
 * other. Never fatal to the caller either way — a lead with no account can still
 * upload through its token and sign in later, so this never throws.
 */
export async function createCustomerAccount(
  email: string,
  name: string,
): Promise<CreateCustomerAccountResult> {
  const svc = getServiceSupabase();
  if (!svc) return { ok: false, reason: "not_configured" };

  const { data, error } = await svc.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: name },
  });

  if (error) {
    // Supabase reports a duplicate address as an error; for us it is the happy
    // path, so it must not read as a reason to abandon the lead.
    //
    // PRIMARY signal: `error.code`, GoTrue's typed, documented error code for
    // admin.createUser on a duplicate address (@supabase/auth-js's ErrorCode
    // union — verified in node_modules — includes both `email_exists` and
    // `user_already_exists`; check both since the union doesn't say which one
    // this endpoint specifically returns). FALLBACK: the message regex below,
    // kept — not replaced — because it is the only signal older SDK versions
    // without a `code` field can give us, and prose is inherently less stable
    // than a documented enum member.
    const duplicateCode =
      error.code === "email_exists" || error.code === "user_already_exists";
    const duplicateMessage = /already (been )?registered|exists/i.test(
      error.message,
    );
    if (duplicateCode || duplicateMessage) {
      return { ok: true, reason: "exists" };
    }
    return { ok: false, reason: "failed" };
  }
  return { ok: true, userId: data.user?.id };
}
