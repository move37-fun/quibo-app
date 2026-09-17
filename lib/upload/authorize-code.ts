/**
 * Minting and checking the one-time code presented at the authorise tap.
 *
 * ⛔ THE PLAINTEXT CODE IS NEVER STORED. `hashAuthorizeCode` is the one writer
 * of `leads.authorize_code_hash` and salts with the lead id, because a 6-digit
 * code has only a million values: a bare SHA-256 column would be a rainbow
 * lookup the moment it leaked, and one code issued to two leads would show up
 * as two identical rows.
 *
 * ⚠️ WEB CRYPTO, NOT `node:crypto`. This runs on Cloudflare Workers.
 * `crypto.subtle` and `crypto.getRandomValues` are the repo's Worker-safe
 * path, the same choice `lib/whatsapp/incoming.ts` makes for Twilio signature
 * verification.
 */
import {
  AUTHORIZE_CODE_MAX_ATTEMPTS,
  AUTHORIZE_CODE_TTL_MS,
} from "@/config/authorize-code";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";

/** Largest multiple of 1e6 below 2**32, for unbiased rejection sampling. */
const UNBIASED_LIMIT = 4_294_000_000;

/**
 * A fresh six-digit code.
 *
 * Rejection sampling rather than a bare modulo: `% 1_000_000` over the full
 * 32-bit range makes the low codes very slightly likelier, and there is no
 * reason to accept even a small bias in a credential.
 */
export function generateAuthorizeCode(): string {
  const scratch = new Uint32Array(1);
  do {
    crypto.getRandomValues(scratch);
  } while (scratch[0] >= UNBIASED_LIMIT);
  return String(scratch[0] % 1_000_000).padStart(6, "0");
}

/** Lowercase hex SHA-256 of `${leadId}:${code}`. */
export async function hashAuthorizeCode(
  leadId: string,
  code: string,
): Promise<string> {
  const data = new TextEncoder().encode(`${leadId}:${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** What the lead row holds about the outstanding code. */
export type StoredAuthorizeCode = {
  readonly hash: string | null;
  readonly expiresAt: string | null;
  readonly attempts: number | null;
};

export type CodeCheck =
  | { outcome: "ok" }
  | { outcome: "none" }
  | { outcome: "expired" }
  | { outcome: "burned" }
  | { outcome: "wrong"; attemptsRemaining: number };

export type CodeUsability = "none" | "expired" | "burned" | "usable";

/**
 * Whether a stored code can be guessed against AT ALL, from stored state
 * alone, with no hash comparison.
 *
 * ⛔ THE CALLER MUST CHECK THIS BEFORE COUNTING AN ATTEMPT. A none/expired/
 * burned code was never usable regardless of what the customer typed, so
 * refusing on it must not cost them a try — same reasoning `checkAuthorizeCode`
 * already encodes, pulled out separately so the route can decide refusal
 * BEFORE the optimistic-concurrency increment rather than after. The checks
 * are the same three, in the same order, deliberately duplicated rather than
 * shared: `checkAuthorizeCode` stays the untouched single source of the full
 * verdict (including the hash comparison) and also now serves as a defensive
 * re-check once the caller holds an attempt slot.
 */
export function codeUsability(
  stored: StoredAuthorizeCode,
  now: number,
): CodeUsability {
  if (!stored.hash) return "none";
  if (!stored.expiresAt || Date.parse(stored.expiresAt) <= now) {
    return "expired";
  }
  if ((stored.attempts ?? 0) >= AUTHORIZE_CODE_MAX_ATTEMPTS) return "burned";
  return "usable";
}

/**
 * Compare what the customer typed against what we stored.
 *
 * Pure, and takes the PRESENTED HASH rather than the code, so the caller owns
 * the one await and this stays testable with no crypto and no clock.
 *
 * ⚠️ EXPIRY IS CHECKED BEFORE CORRECTNESS, so a correct-but-late code reads as
 * "expired" and not as "wrong". Telling someone their digits were wrong when
 * they were right sends them hunting a typo that is not there. It also means a
 * late guess never burns an attempt on a code that is already dead.
 */
export function checkAuthorizeCode(
  stored: StoredAuthorizeCode,
  presentedHash: string,
  now: number,
): CodeCheck {
  if (!stored.hash) return { outcome: "none" };
  if (!stored.expiresAt || Date.parse(stored.expiresAt) <= now) {
    return { outcome: "expired" };
  }

  const used = stored.attempts ?? 0;
  if (used >= AUTHORIZE_CODE_MAX_ATTEMPTS) return { outcome: "burned" };

  // Constant-time: the hashes are fixed length, so length is not the secret.
  if (timingSafeEqual(stored.hash, presentedHash)) return { outcome: "ok" };

  return {
    outcome: "wrong",
    attemptsRemaining: AUTHORIZE_CODE_MAX_ATTEMPTS - used - 1,
  };
}

/** The expiry stamp for a code minted now. */
export function authorizeCodeExpiryFrom(now: number): string {
  return new Date(now + AUTHORIZE_CODE_TTL_MS).toISOString();
}
