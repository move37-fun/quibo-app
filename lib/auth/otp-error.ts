/**
 * Human copy for a failed `signInWithOtp`, separating the project-wide email
 * rate limit from a genuine send failure.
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
 * NOT A LIMITER. This is copy only. SignupForm's own "ON RATE LIMITING" note
 * still holds: GoTrue's limit is the control that binds, an in-Worker counter
 * cannot count anything across ephemeral isolates, and the durable answer is a
 * Cloudflare WAF rule. This just stops us misreporting the limit when it fires.
 *
 * NO ENUMERATION CHANGE. A 429 is a property of the project, not of the address,
 * so this message reveals nothing about whether an account exists — which is why
 * it is safe to share with /login, where that distinction is load-bearing.
 */

/** The fields we read off a Supabase `AuthError`, structurally so neither form
 *  has to import the SDK's error class just to render a sentence. */
export type OtpSendError = {
  code?: string;
  status?: number;
  message?: string;
};

export const RATE_LIMITED_MESSAGE =
  "Too many emails have gone out in the last hour — there's nothing wrong with your address. Please try again in a few minutes.";

export const GENERIC_SEND_FAILURE_MESSAGE =
  "Could not send the link. Check the address and try again.";

/**
 * Picks the message for a send error. Any 429 counts as rate limiting — GoTrue
 * has several codes for it (`over_email_send_rate_limit`, `over_request_rate_limit`)
 * and may add more, and "wait, then retry" is the right advice for all of them,
 * so the status is trusted rather than an allow-list of codes going stale.
 */
export function otpSendErrorMessage(error: OtpSendError): string {
  if (error.status === 429 || error.code === "over_email_send_rate_limit") {
    return RATE_LIMITED_MESSAGE;
  }
  return GENERIC_SEND_FAILURE_MESSAGE;
}
