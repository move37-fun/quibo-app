/**
 * Human copy for a failed `signInWithOtp`, separating the project-wide email
 * rate limit, a missing account, and a genuine send failure.
 *
 * WHY THIS EXISTS. GoTrue caps auth email at `rate_limit_email_sent` per hour
 * across the WHOLE project — measured at 30/hour on 17 Aug 2026, and shared by
 * /login, /signup and every other auth email, so ten signups plus resends and a
 * few staff logins draw on one pool. Past the ceiling it returns
 * `429 over_email_send_rate_limit` and creates NO `auth.users` row, so the person
 * is left with no account and no link.
 *
 * Both forms used to answer that with "Could not send the link. Check the address
 * and try again", which is wrong in both halves: the address is fine, and
 * retrying is the one thing that cannot work until the hour rolls over. So we
 * told the customer to retry-loop and implied their own address was at fault —
 * on the only door into an account, in a funnel that already lost 29 of 30 leads
 * after the click.
 *
 * THE SAME MISTAKE, ONE ERROR ALONG: `otp_disabled`. LoginForm pins
 * `shouldCreateUser: false`, so an address GoTrue has never seen comes back
 * `422 otp_disabled "Signups not allowed for otp"` — and that fell through to
 * the generic copy too, telling a brand-new subbie to check an address that was
 * perfectly fine and to retry something that can never succeed from that form.
 * Reproduced against quibo-test on 18 Aug 2026; it is what a new Outlook user
 * hit after the navbar sent every signed-out visitor to /login.
 *
 * SURFACE-DEPENDENT, WHICH IS WHY `context` IS REQUIRED. The same wire error
 * means two different things on the two doors. On the sign-in door it means "no
 * such account" and the remedy is /signup. On the sign-up door, where
 * `shouldCreateUser` is already true, it can ONLY mean the project itself has
 * signups switched off (`disable_signup`) — a misconfiguration, not anything the
 * visitor can act on, and "create an account" there would be a loop. Making the
 * argument required rather than defaulted forces a third call site to choose.
 *
 * `canSignUp` EXISTS SO THE COPY CANNOT PROMISE A DEAD ROUTE. /signup is gated
 * on CUSTOMER_DASHBOARD_ENABLED, which defaults false, and in an admin-only
 * environment it 404s — app/login/page.tsx already hides its sign-up link for
 * exactly that reason, and this message has to hide with it. There, accounts
 * come from a staff invite or the seed script, so that is what we say.
 *
 * NOT A LIMITER. This is copy only. SignupForm's own "ON RATE LIMITING" note
 * still holds: GoTrue's limit is the control that binds, an in-Worker counter
 * cannot count anything across ephemeral isolates, and the durable answer is a
 * Cloudflare WAF rule. This just stops us misreporting the limit when it fires.
 *
 * ENUMERATION, STATED HONESTLY. The no-account message DOES confirm that an
 * address has no account, which the older comments here claimed /login avoided.
 * That claim was already untrue in practice: an unknown address rendered a red
 * error while a known one rendered "check your email", so the two states were
 * visibly different anyway — the copy was misleading without being any more
 * private. Self-serve signup is open at /signup, so "has an account" stopped
 * being a secret worth keeping the moment that shipped; what `shouldCreateUser:
 * false` still protects is the thing that matters, which is that no stranger can
 * make us email a link to a staff-provisioned address. A 429 remains a property
 * of the project rather than of the address, so that branch reveals nothing.
 */

/** The fields we read off a Supabase `AuthError`, structurally so neither form
 *  has to import the SDK's error class just to render a sentence. */
export type OtpSendError = {
  code?: string;
  status?: number;
  message?: string;
};

/**
 * Which door the failure happened on, and — on the sign-in door only — whether
 * self-serve sign-up is reachable in this environment. The sign-up form needs no
 * such flag: it *is* the sign-up surface, so the question cannot arise there.
 */
export type OtpSendContext =
  | { surface: "signin"; canSignUp: boolean }
  | { surface: "signup" };

export const RATE_LIMITED_MESSAGE =
  "Too many emails have gone out in the last hour: there's nothing wrong with your address. Please try again in a few minutes.";

export const GENERIC_SEND_FAILURE_MESSAGE =
  "Could not send the link. Check the address and try again.";

export const SERVICE_SEND_FAILURE_MESSAGE =
  "We couldn't send your email link right now. Please try again later.";

export const NO_ACCOUNT_MESSAGE =
  "We couldn't find an account for that address. If you're new, create an account and we'll email you a link.";

export const NO_ACCESS_MESSAGE =
  "That address doesn't have access. Ask an admin to invite you.";

export const SIGNUP_UNAVAILABLE_MESSAGE =
  "Sign-up isn't available right now. Please try again later.";

/**
 * Picks the message for a send error. Any 429 counts as rate limiting — GoTrue
 * has several codes for it (`over_email_send_rate_limit`, `over_request_rate_limit`)
 * and may add more, and "wait, then retry" is the right advice for all of them,
 * so the status is trusted rather than an allow-list of codes going stale.
 *
 * `otp_disabled` is matched on the CODE alone, not the 422: the status is shared
 * with unrelated validation failures, and a bare 422 carrying no code must keep
 * falling through to the generic copy.
 */
export function otpSendErrorMessage(
  error: OtpSendError,
  context: OtpSendContext,
): string {
  if (error.status === 429 || error.code === "over_email_send_rate_limit") {
    return RATE_LIMITED_MESSAGE;
  }
  if (error.code === "otp_disabled") {
    if (context.surface === "signup") return SIGNUP_UNAVAILABLE_MESSAGE;
    return context.canSignUp ? NO_ACCOUNT_MESSAGE : NO_ACCESS_MESSAGE;
  }
  // A 5xx is a service-side failure, including a provider's rejected SMTP
  // attempt. The address cannot fix it, and GoTrue's message can contain
  // provider internals that should not be shown to the visitor.
  if (error.status && error.status >= 500) {
    return SERVICE_SEND_FAILURE_MESSAGE;
  }
  return GENERIC_SEND_FAILURE_MESSAGE;
}
