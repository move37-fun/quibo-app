import { readEnv } from "@/lib/env";

export function waitlistOnlyMode(): boolean {
  return readEnv("WAITLIST_ONLY_MODE") === "true";
}

export function waitlistHomepageEnabled(): boolean {
  return waitlistOnlyMode() || readEnv("WAITLIST_HOME_ENABLED") === "true";
}

export function waitlistSignupClosed(): boolean {
  return readEnv("WAITLIST_SIGNUP_CLOSED") === "true";
}
