/**
 * Browser sign-in without an inbox.
 *
 * /auth/callback redeems `?token_hash=…&type=magiclink` through verifyOtp, which needs no
 * PKCE code_verifier. That branch exists so one admin can mint a link for someone else on
 * another machine, and it is exactly what lets this harness sign itself in: mint with the
 * service-role key, redeem in the browser, keep the cookies.
 */
import type { BrowserContext } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import type { HarnessEnv } from "./env.mjs";

/** Mint a one-shot magic link and redeem it in `context`, leaving it signed in as `email`. */
export async function signInAs(
  context: BrowserContext,
  email: string,
  env: HarnessEnv,
): Promise<void> {
  const sb = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { data, error } = await sb.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (error)
    throw new Error(`Could not mint a link for ${email}: ${error.message}`);

  const tokenHash = data.properties?.hashed_token;
  if (!tokenHash) throw new Error(`No hashed_token returned for ${email}`);

  const page = await context.newPage();
  const url = `${env.baseUrl}/auth/callback?token_hash=${tokenHash}&type=magiclink`;
  await page.goto(url, { waitUntil: "domcontentloaded" });

  // The callback bounces to the role's home. Landing back on /login means the
  // redemption failed, and the reason is in a coarse ?error tag on that URL.
  const landed = page.url();
  if (landed.includes("/login")) {
    await page.close();
    throw new Error(
      `Sign-in failed for ${email}; callback bounced to ${landed}`,
    );
  }
  await page.close();
}

/** Create a confirmed auth user if absent. Returns true when it had to create one. */
export async function ensureUser(
  email: string,
  env: HarnessEnv,
): Promise<boolean> {
  const sb = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false },
  });
  // email_confirm skips delivery entirely: nothing is sent to this address.
  const { error } = await sb.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (!error) return true;
  if (/already|registered|exists/i.test(error.message)) return false;
  throw new Error(`Could not ensure user ${email}: ${error.message}`);
}
