/**
 * Hand work to the platform to finish after the response has been sent.
 *
 * THE ONLY PLACE THIS REPO TOUCHES ctx. getCloudflareContext() is used elsewhere to
 * read `env` (lib/env.ts, lib/filing/load-templates.ts); its `ctx` — the
 * ExecutionContext — has never been used, and no queue, cron trigger or Durable
 * Object is declared in wrangler.jsonc. So this is the application's entire
 * background-execution surface, deliberately one function wide: anything that wants
 * to outlive a response comes through here, where the reasoning lives.
 *
 * getCloudflareContext THROWS outside a Cloudflare or dev context — in Vitest, for
 * instance — so a missing context returns FALSE rather than throwing. The caller
 * still answers 202: the work simply will not run, which is the correct local-dev
 * behaviour and matches how an unset OPS_ALERT_NUMBER turns alerts off rather than
 * into an error. A caller that needs a human to know nothing will happen logs on
 * `false` (see the step route).
 *
 * IT MUST NEVER MAKE THE CALLER WAIT. `waitUntil` receives the promise; nothing here
 * awaits it. That is the load-bearing property of the trampoline the statement
 * pipeline hops through — hop N awaits hop N+1's response headers, so work performed
 * before responding would nest every hop inside its predecessor and collapse the
 * whole chain back into one ~100-second edge budget.
 */

import { getCloudflareContext } from "@opennextjs/cloudflare";

export function scheduleBackground(work: () => Promise<void>): boolean {
  try {
    const { ctx } = getCloudflareContext();
    // `ctx` is typed as always present, but a partial or stubbed context would throw
    // a TypeError out of a route that has already decided to answer 202 — so this is
    // checked rather than assumed, and reported as "no background execution here".
    if (typeof ctx?.waitUntil !== "function") return false;
    ctx.waitUntil(work());
    return true;
  } catch {
    return false;
  }
}
