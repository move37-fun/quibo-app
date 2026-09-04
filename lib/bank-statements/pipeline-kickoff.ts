/**
 * Start the pipeline for a freshly uploaded batch.
 *
 * AWAITED, NOT FIRE-AND-FORGET, and swallowing everything — the idiom
 * submit-by-token already uses for the ops SMS ("Awaited so the Worker isn't torn
 * down mid-request"). A bare fire-and-forget fetch can be discarded before it is even
 * dispatched. This is cheap to await because the step route answers 202 before doing
 * any work.
 *
 * ⚠️ IT MUST NEVER FAIL AN UPLOAD. By the time this runs, the files are in the bucket
 * and the row is inserted. Every missing ingredient — flag off, no token, no
 * BASE_URL — is a silent no-op, so tests and local dev behave exactly like
 * production-with-automation-off.
 *
 * Deliberately NOT the same function as `dispatchNextHop` (lib/bank-statements/
 * pipeline-runner.ts), even though the request they send is identical apart from
 * `hop`: importing PIPELINE_STEP_PATH from the runner would make store.ts →
 * pipeline-kickoff.ts → pipeline-runner.ts → store.ts a real import cycle, since the
 * runner already imports the store to read a batch. Both read the path from the leaf
 * config module instead.
 */
import {
  AUTO_PIPELINE_ENABLED,
  PIPELINE_STEP_PATH,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";

export async function kickOffStatementPipeline(batchId: string): Promise<void> {
  // Off by default in every environment — see AUTO_PIPELINE_ENABLED's own doc.
  if (!AUTO_PIPELINE_ENABLED) return;

  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  const token = readEnv("PIPELINE_TOKEN");
  // Unset ⇒ never an unauthenticated POST and never a relative URL guessed at.
  // Nothing has been transmitted yet, so stopping here costs an admin click.
  if (!base || !token) return;

  try {
    const response = await fetch(`${base}${PIPELINE_STEP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ batchId, hop: 0 }),
    });
    if (!response.ok) {
      // Logged only — never surfaced to the upload response. An operator can still
      // run parse + categorise by hand from /admin.
      console.error("[pipeline] kickoff dispatch refused", {
        batchId,
        status: response.status,
      });
    }
  } catch (err) {
    console.error("[pipeline] kickoff dispatch threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
