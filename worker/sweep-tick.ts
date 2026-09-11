/**
 * What the cron trigger does, once a minute, in every environment.
 *
 * ---------------------------------------------------------------------------
 * IT CALLS THE SWEEP ROUTE OVER HTTP. IT DOES NOT RUN PIPELINE CODE.
 * ---------------------------------------------------------------------------
 * That is the design's load-bearing simplification, not laziness. `readEnv()` resolves
 * bindings through `getCloudflareContext()`, which the generated `fetch` handler
 * establishes via `runWithCloudflareRequestContext`. A `scheduled()` handler runs
 * OUTSIDE that async-local context, and the `process.env` fallback carries no bindings
 * on Workers — so pipeline code called from here would read every flag and every
 * secret as unset and silently take its off branch. Going over HTTP puts the work back
 * inside a normal request, where all of that already works.
 *
 * It also resets the invocation budget: a scheduled event begins a FRESH chain, which
 * is exactly why a swept batch can run another leg when the previous one ran out.
 *
 * This module imports nothing from `@/` on purpose — it is bundled into the Worker
 * entry, and pulling the app's module graph in would drag the Next runtime with it.
 * The one duplicated value, the path below, is pinned to the app's constant by a test.
 */

/** Mirror of PIPELINE_SWEEP_PATH in config/auto-pipeline.ts. A test pins the two. */
export const SWEEP_PATH = "/api/internal/statement-pipeline/sweep";

export type SweepEnv = {
  BASE_URL?: string;
  PIPELINE_TOKEN?: string;
};

export async function sweepStalledBatches(
  env: SweepEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const base = env.BASE_URL?.replace(/\/+$/, "");
  const token = env.PIPELINE_TOKEN;
  // UNSET ⇒ OFF. Never an unauthenticated POST, never a relative URL guessed at —
  // the rule kickOffStatementPipeline and dispatchNextHop already follow.
  if (!base || !token) {
    console.log("[pipeline-cron] not configured; nothing to do", {
      hasBaseUrl: Boolean(base),
      hasToken: Boolean(token),
    });
    return;
  }

  try {
    const response = await fetchImpl(`${base}${SWEEP_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    // The body is four integers and carries no customer data — see the sweep route.
    // Logged on every outcome because a 200 reporting `resumed: 0` and a 401 are very
    // different states that the status line alone does not distinguish for a reader.
    console.log("[pipeline-cron] swept", {
      status: response.status,
      body: await response.text(),
    });
  } catch (error) {
    // NEVER THROWS: a scheduled invocation has no caller to report to, and an
    // unhandled rejection here is an unattributable background crash.
    console.error("[pipeline-cron] sweep failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
