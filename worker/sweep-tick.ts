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
export const CIS_SWEEP_PATH = "/api/internal/cis-statement-pipeline/sweep";
export const PREPARED_RETURN_CLEANUP_PATH =
  "/api/internal/prepared-returns/cleanup";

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
    const body = await response.text();
    // This cron replaces a scheduled GitHub Action whose only observability was going
    // red in the Actions tab on a token drift — the actual failure mode that has
    // already happened once on this project. So the log LEVEL has to carry that signal
    // rather than treating every outcome as equally quiet info:
    if (response.status === 404) {
      // A legitimate, deliberate "off" — the target environment has
      // AUTO_PIPELINE_ENABLED unset — not a fault, so it stays at info.
      console.log("[pipeline-cron] swept", {
        status: response.status,
        body,
        note: "404 likely means AUTO_PIPELINE_ENABLED is unset in this environment",
      });
    } else if (!response.ok) {
      // 401 specifically means the token does not match the target environment's
      // PIPELINE_TOKEN — the failure that has actually occurred before. Any other
      // non-2xx (5xx, …) is equally worth surfacing loudly.
      console.error("[pipeline-cron] sweep failed", {
        status: response.status,
        body,
        note:
          response.status === 401
            ? "401 likely means PIPELINE_TOKEN does not match this environment"
            : undefined,
      });
    } else {
      console.log("[pipeline-cron] swept", { status: response.status, body });
    }

    // CIS has a separate lease identity and sweep route. Keep this as a second
    // request so a CIS recovery cannot weaken bank-batch sweep semantics.
    const cisResponse = await fetchImpl(`${base}${CIS_SWEEP_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    const cisBody = await cisResponse.text();
    if (!cisResponse.ok && cisResponse.status !== 404) {
      console.error("[pipeline-cron] CIS sweep failed", {
        status: cisResponse.status,
        body: cisBody,
      });
    } else {
      console.log("[pipeline-cron] CIS swept", {
        status: cisResponse.status,
        body: cisBody,
      });
    }
  } catch (error) {
    // NEVER THROWS: a scheduled invocation has no caller to report to, and an
    // unhandled rejection here is an unattributable background crash.
    console.error("[pipeline-cron] sweep failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Prune expired private PDFs once per hour through a normal Worker request. */
export async function sweepExpiredPreparedReturns(
  env: SweepEnv,
  at: number,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (new Date(at).getUTCMinutes() !== 5) return;
  const base = env.BASE_URL?.replace(/\/+$/, "");
  const token = env.PIPELINE_TOKEN;
  if (!base || !token) return;
  try {
    const response = await fetchImpl(`${base}${PREPARED_RETURN_CLEANUP_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      console.error(
        "[filing-cron] prepared PDF cleanup failed",
        response.status,
      );
    }
  } catch (error) {
    console.error("[filing-cron] prepared PDF cleanup failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
