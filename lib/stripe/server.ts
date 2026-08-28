/**
 * Server-only Stripe client.
 *
 * Uses the SECRET key, so this module must NEVER be imported into client
 * components — only into route handlers / server code (mirrors
 * lib/supabase/server.ts).
 *
 * Cloudflare Workers note: the Stripe Node SDK must be configured with the
 * fetch-based HTTP client (`Stripe.createFetchHttpClient()`) because Workers
 * have no Node `http` module. Webhook signature verification must likewise use
 * the async `constructEventAsync` with `Stripe.createSubtleCryptoProvider()`
 * (the sync `constructEvent` throws "SubtleCryptoProvider cannot be used in a
 * synchronous context" on Workers) — see app/api/stripe/webhook/route.ts.
 */

import "server-only";
import Stripe from "stripe";
import { readEnv } from "@/lib/env";

/**
 * Stripe API version this integration is pinned to. Pinning keeps request/response
 * shapes stable when the installed `stripe` package bumps its default. Matches the
 * version the installed SDK targets.
 */
export const STRIPE_API_VERSION = "2026-07-29.dahlia" as const;

/**
 * Build a Stripe client for the current environment, or return null if the env
 * isn't configured (e.g. local dev without `.dev.vars`, or before keys are wired).
 * Mirrors getServiceSupabase() so call sites can treat "no key" as "billing off".
 */
export function getStripe(): Stripe | null {
  const key = readEnv("STRIPE_SECRET_KEY");
  if (!key) return null;

  return new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    httpClient: Stripe.createFetchHttpClient(),
  });
}
