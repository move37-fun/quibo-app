/**
 * The one-time code presented at the authorise tap on the tokenised journey.
 *
 * ⛔ `AUTHORIZE_CODE_REQUIRED` DEFAULTS CLOSED, and unset means false. UK SMS
 * geo-permission is an outstanding step on the Twilio account: the rail is
 * built and will not deliver until it is enabled. A mandatory code that cannot
 * arrive would lock every subbie out of `/upload/[token]/return`, which is the
 * only screen in the product that takes money. Turn this on only once a real
 * UK handset has received a real code from the target environment.
 *
 * ⚠️ Turning it OFF does not stop a code being minted or verified. The route
 * still accepts and checks a code when the client sends one; the flag governs
 * only whether a MISSING code refuses the authorise. That asymmetry is
 * deliberate, so the rail can be exercised end to end on staging before the
 * gate is armed.
 */
import { readEnv } from "@/lib/env";

/** Whether a missing code refuses an authorise on the token branch. */
export const AUTHORIZE_CODE_REQUIRED =
  readEnv("AUTHORIZE_CODE_REQUIRED") === "true";

/** How long a minted code stays acceptable. */
export const AUTHORIZE_CODE_TTL_MS = 10 * 60 * 1000;

/** Wrong guesses before the code is burned and a new one must be requested. */
export const AUTHORIZE_CODE_MAX_ATTEMPTS = 5;

/**
 * How long before another code may be texted.
 *
 * Deliberately a SEPARATE constant from `SIGN_IN_LINK_THROTTLE_MS` and
 * `RETURN_LINK_THROTTLE_MS`, matching the separate column behind it, and
 * deliberately much shorter than both: those two resend an idempotent LINK,
 * where a ten-minute lockout costs nothing, while a code that does not arrive
 * leaves a paying customer stuck with nothing to type.
 */
export const AUTHORIZE_CODE_THROTTLE_MS = 60 * 1000;
