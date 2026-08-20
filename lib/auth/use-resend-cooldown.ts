"use client";

/**
 * The countdown that holds a "Send it again" button shut between magic-link
 * sends. Shared by BOTH doors — components/admin/LoginForm.tsx and
 * components/auth/SignupForm.tsx — so the mechanical half of the affordance
 * cannot drift apart while each card keeps its own copy.
 *
 * WHY A COOLDOWN AT ALL. GoTrue enforces a per-address interval of its own, so
 * an immediately pressable resend would mostly produce an error. A button that
 * invites a failure is worse than no button on the only door into an account:
 * the person already believes something is broken, which is why they are
 * pressing it.
 *
 * DELIBERATELY NOT A RATE LIMITER, and it must not be mistaken for one — it is
 * client state, so it stops an honest second press, not an attacker. The control
 * that actually binds is GoTrue's own limit (see the ON RATE LIMITING note in
 * SignupForm.tsx); the durable answer for abuse is a Cloudflare WAF rule on
 * these paths, which is console work tracked separately. An in-Worker counter
 * cannot count anything across ephemeral isolates.
 *
 * WHAT THIS HOOK DOES NOT CARRY: `shouldCreateUser`. Each form makes its own
 * `signInWithOtp` call with that option written literally, because it is the
 * entire difference between the staff door and account creation — as a prop on
 * anything shared it becomes a call-site detail one refactor away from being
 * flipped by accident. Both forms' headers say the same thing about merging
 * them; this hook stays on the safe side of that line by holding only a number.
 */

import { useCallback, useEffect, useState } from "react";

/**
 * Seconds to hold the resend shut after each send. Tracks GoTrue's default
 * per-address interval — one place to follow if the project's Auth → Rate
 * Limits setting is ever moved off the default.
 */
export const RESEND_COOLDOWN_SECONDS = 60;

/** The button's own label, shared so the two cards can't word the wait differently. */
export function resendLabel(secondsLeft: number): string {
  return secondsLeft > 0 ? `Send it again in ${secondsLeft}s` : "Send it again";
}

/**
 * Counts `RESEND_COOLDOWN_SECONDS` down to zero, restartable. Call `start()`
 * after every send — including the FIRST one, since that email is what begins
 * GoTrue's interval.
 */
export function useResendCooldown() {
  const [secondsLeft, setSecondsLeft] = useState(0);
  const running = secondsLeft > 0;

  // Keyed on `running`, not on `secondsLeft`, so one interval spans the whole
  // countdown: re-creating the timer each tick would restart the second, and a
  // re-scheduled timeout would need a render between ticks to exist at all.
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  const start = useCallback(() => setSecondsLeft(RESEND_COOLDOWN_SECONDS), []);

  return { secondsLeft, canResend: !running, start };
}
