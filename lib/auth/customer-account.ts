/**
 * Create a customer's Supabase auth account at Facebook lead-form intake, ahead
 * of the subbie ever meeting a signup form.
 *
 * WHY UP FRONT. Facebook lead-form submissions never visit /signup, so if we
 * waited for that step nobody would ever get an account. Pre-creating one here
 * is what lets Task 8's later one-tap sign-in link work, and it guarantees the
 * account email matches the Facebook form's exactly (no typo, no mismatch
 * against findAdoptableCases).
 *
 * `email_confirm: true` because the address came from Meta's form rather than
 * from someone typing it into ours, and because NO mail is sent here — the
 * sign-in link is minted on demand later (see app/api/upload/sign-in-link).
 * Sending a magic link now would be useless: it expires in about an hour, and
 * subbies reply in days, not minutes.
 *
 * `getServiceSupabase()` — not lib/admin/data.ts's `getAdminSupabase()` — on
 * purpose: this runs from an unattended webhook, not a staff session behind an
 * already-checked admin gate, so a missing environment must be a reportable
 * `not_configured` reason rather than a thrown exception that kills the intake.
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
 * An already-existing account is a SUCCESS, not an error: the same person can
 * fill the Facebook form twice, or have signed up through the calculator
 * earlier. Never fatal to the caller either way — a lead with no account can
 * still upload through its token and sign in later, so this never throws.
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
