/**
 * ============================================================================
 *  GOOGLE SIGN-IN — PER-ENVIRONMENT GATE
 * ============================================================================
 *
 *  Whether the "Continue with Google" button renders on /login and /signup.
 *
 *  WHY THIS IS A FLAG AND NOT JUST CODE. Every other gate in config/ guards a
 *  decision (is this figure signed off, may we charge). This one guards an
 *  EXTERNAL PRECONDITION that no deploy can satisfy:
 *
 *    1. A Google Cloud OAuth 2.0 client and a configured consent screen; and
 *    2. the Google provider enabled in the Supabase dashboard, with that
 *       client id and secret pasted in.
 *
 *  Both are per-project, so quibo-test (staging) and quibo-live (production)
 *  are configured independently — enabling one does nothing for the other.
 *  Until they are done, `signInWithOAuth({ provider: "google" })` fails with
 *  "Unsupported provider: provider is not enabled". So the button ships dark
 *  and the var is flipped once the consoles agree with the code, rather than
 *  shipping a button whose only behaviour is an error.
 *
 *  THE REDIRECT URI THAT ACTUALLY MATTERS is Supabase's, not ours:
 *  https://<project-ref>.supabase.co/auth/v1/callback — NOT /auth/callback on
 *  this app. Supabase completes the OAuth handshake and then bounces to the
 *  `redirectTo` we pass, which IS our /auth/callback. Registering our own
 *  callback in Google Cloud instead is the classic failure and presents as
 *  redirect_uri_mismatch.
 *
 *  THIS FLAG AUTHORISES NOTHING. It only decides whether a second sign-in
 *  affordance is offered. Who ends up with an account, and what they can then
 *  see, is unchanged: the `handle_new_user` trigger creates a profile with
 *  role 'user' whatever the provider, and each dashboard still checks its own
 *  flag plus requireAdmin()/getCurrentProfile().
 *
 *  SERVER-SIDE ONLY — read in a Server Component and threaded down as a prop,
 *  like the Supabase url/anon key. `readEnv` reaches the Cloudflare context,
 *  which does not exist in the browser.
 * ============================================================================
 */

import { readEnv } from "@/lib/env";

/**
 * True when the Google button should render. Set the non-secret Worker var
 * GOOGLE_AUTH_ENABLED="true" per environment, AFTER both consoles are done.
 */
export const GOOGLE_AUTH_ENABLED = readEnv("GOOGLE_AUTH_ENABLED") === "true";
