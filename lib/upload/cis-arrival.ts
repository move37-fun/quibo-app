/**
 * The CIS statements a lead has already sent us, for the pre-account upload screens.
 *
 * WHY THIS EXISTS: CIS documents were invisible on every surface a subbie reaches
 * before they have an account. `ParseProgressList` covered bank statements only, and
 * the tokenised page re-renders the same empty CIS form after an upload, because a
 * files-only submission deliberately does NOT spend the token and `resolveToken`
 * therefore still reports `valid`. Somebody who had just sent twelve statements saw a
 * screen identical to somebody who had sent none.
 *
 * THE SIGNED-IN EQUIVALENT IS `lib/dashboard/documents.ts`, and this is deliberately
 * not a call into it: that module may name every bank batch too, and it is reached
 * only after `findAdoptableCases(profile.email)` has proved the case belongs to the
 * viewer. This one answers the narrower question the token and the lead id can carry.
 *
 * ⛔ OWNERSHIP IS NOT CHECKED HERE. The caller must already have established it, the
 * same contract `loadCaseDocuments` states. The route resolves the lead from the
 * token when it has one, and otherwise from a lead id that is itself the proof.
 *
 * The upload token IS read here, because `listCisFiles` needs it to build the storage
 * prefix. It never leaves: the return value carries names and paths, and
 * `buildParseProgress` drops the paths before anything reaches a client.
 */

import "server-only";
import { isCisAiAdmissionEnabled } from "@/config/auto-pipeline";
import { listCisFiles } from "@/lib/admin/files";
import { holdReference } from "@/lib/bank-statements/hold-reference";
import { getCisParseTarget } from "@/lib/cis-documents/parse-target";
import { getParsedCisStatementsForDocument } from "@/lib/cis-documents/parsed-store";
import { readCisPipelineActivity } from "@/lib/cis-documents/pipeline-lease";
import { readCisPipelinePauses } from "@/lib/cis-documents/pipeline-queue";
import { summarizeCisFiles } from "@/lib/cis-documents/pipeline-status";
import {
  documentHasProcessingHold,
  type ProcessingHold,
} from "@/lib/pipeline/processing-hold";
import { getServiceSupabase } from "@/lib/supabase/server";
import { documentRemovalReference } from "@/lib/upload/document-removal-reference";
import type { CisArrivalInput } from "@/lib/upload/parse-progress";

/** The later of two nullable timestamps, as the string it was stored as. */
function newer(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/**
 * Everything this lead has sent through either CIS door, or null when nothing has
 * arrived and when we could not look.
 *
 * ⚠️ NULL COVERS BOTH CASES ON PURPOSE. Both render as no section, so neither claims
 * anything; see `ParseProgress.cis`. What must never happen is the third shape, an
 * arrival reported with no evidence behind it.
 *
 * Never throws: this feeds a polling screen, and a storage hiccup must not take the
 * whole progress response down with it.
 */
export async function loadCisArrival(
  leadId: string,
  viewerToken: string,
  retryPaths: ReadonlySet<string> = new Set(),
  holds: readonly Pick<
    ProcessingHold,
    "document_id" | "family" | "sha256"
  >[] = [],
): Promise<CisArrivalInput | null> {
  const client = getServiceSupabase();
  if (!client) return null;

  // Every upload door stamps the same document receipt field.
  const { data, error } = await client
    .from("upload_links")
    .select("id, upload_token, statements_received_at")
    .eq("lead_id", leadId)
    .not("statements_received_at", "is", null)
    .order("created_at", { ascending: false });

  if (error || !data)
    return { files: [], receivedAt: null, stateReadFailed: true };
  if (data.length === 0) return null;
  const activeRows = data;
  if (activeRows.length === 0) return null;

  const files: CisArrivalInput["files"][number][] = [];
  const uploads: NonNullable<CisArrivalInput["uploads"]>[number][] = [];
  let stateReadFailed = false;
  let processingActive = false;
  let receivedAt: string | null = null;
  const pauses = isCisAiAdmissionEnabled()
    ? await readCisPipelinePauses(
        activeRows.flatMap((row) => (row.id ? [String(row.id)] : [])),
      )
    : [];
  if (!pauses) stateReadFailed = true;
  const pauseByUpload = new Map(
    (pauses ?? []).map((pause) => [pause.uploadLinkId, pause]),
  );
  const processingPauses: NonNullable<
    CisArrivalInput["processingPauses"]
  >[number][] = [];

  for (const row of activeRows) {
    receivedAt = newer(
      receivedAt,
      row.statements_received_at ? String(row.statements_received_at) : null,
    );

    // No token means no prefix to list. Skipping the listing is the only safe
    // reading: a bare lead prefix would enumerate every token's folder at once.
    const token = row.upload_token ? String(row.upload_token) : "";
    if (!token) {
      stateReadFailed = true;
      continue;
    }
    const removeRefFor = (path: string | undefined) =>
      path
        ? documentRemovalReference(viewerToken, String(row.id), path)
        : undefined;
    // Older test doubles and pre-pipeline deployments may not return the id
    // column. Preserve the receipt projection in that compatibility window.
    if (!row.id) {
      stateReadFailed = true;
      try {
        const listed = await listCisFiles(leadId, token);
        for (const file of listed) {
          files.push({ name: file.name, path: file.path });
        }
        uploads.push({
          receivedAt: row.statements_received_at ?? null,
          files: listed.map((file, index) => ({
            name: file.name,
            path: file.path,
            openRef: holdReference(viewerToken, "", index),
          })),
        });
      } catch {
        // The arrival marker remains authoritative even when storage is unavailable.
      }
      continue;
    }

    try {
      const target = await getCisParseTarget(String(row.id));
      const receivedAt = row.statements_received_at
        ? String(row.statements_received_at)
        : null;
      if (!target.ok) {
        stateReadFailed = true;
        const listed = await listCisFiles(leadId, token);
        for (const file of listed) {
          files.push({ name: file.name, path: file.path });
        }
        uploads.push({
          receivedAt,
          files: listed.map((file, index) => ({
            name: file.name,
            path: file.path,
            openRef: holdReference(viewerToken, String(row.id), index),
            removeRef: removeRefFor(file.path),
          })),
        });
        continue;
      }
      const [parsed, activity] = await Promise.all([
        getParsedCisStatementsForDocument(String(row.id)),
        readCisPipelineActivity(String(row.id)),
      ]);
      if (!parsed || !activity) {
        stateReadFailed = true;
        for (const file of target.target.files) {
          files.push({ name: file.name, path: file.path });
        }
        uploads.push({
          receivedAt,
          files: target.target.files.map((file, index) => ({
            name: file.name,
            path: file.path,
            openRef: holdReference(viewerToken, String(row.id), index),
            removeRef: removeRefFor(file.path),
          })),
        });
        continue;
      }
      if (activity.liveClaim) processingActive = true;
      const statuses = summarizeCisFiles(
        target.target.files.map((file) => ({
          name: file.name,
          path: file.path,
        })),
        parsed.map((item) => ({
          filePath: item.filePath,
          outcome: item.outcome,
          reconCode: item.reconCode,
          parsed: item.parsed,
          parsedAt: item.parsedAt,
        })),
        activity.liveClaim,
        new Set(
          target.target.files.flatMap((file, index) =>
            documentHasProcessingHold(
              { id: file.id, family: "cis", sha256: file.sha256 },
              holds,
            )
              ? [index]
              : [],
          ),
        ),
      );
      const pause = pauseByUpload.get(String(row.id));
      if (pause && statuses.some((file) => file.state === "waiting"))
        processingPauses.push({ retryAt: pause.retryAt, reason: pause.reason });
      const retryFor = (file: (typeof statuses)[number]) =>
        file.state === "failed" && file.path && retryPaths.has(file.path)
          ? documentRemovalReference(viewerToken, leadId, file.path)
          : undefined;
      for (const file of statuses) {
        files.push({
          name: file.name,
          path: file.path ?? undefined,
          state: retryFor(file) ? "waiting" : file.state,
          ...(file.path
            ? {
                reuploadRef: documentRemovalReference(
                  viewerToken,
                  leadId,
                  file.path,
                ),
              }
            : {}),
          ...(retryFor(file) ? { automaticRetryRef: retryFor(file) } : {}),
          ...(!retryFor(file) && file.reason ? { reason: file.reason } : {}),
        });
      }
      uploads.push({
        receivedAt,
        files: statuses.map((file, index) => ({
          name: file.name,
          path: file.path ?? undefined,
          openRef: holdReference(viewerToken, String(row.id), index),
          removeRef: removeRefFor(file.path ?? undefined),
          state: retryFor(file) ? "waiting" : file.state,
          ...(file.path
            ? {
                reuploadRef: documentRemovalReference(
                  viewerToken,
                  leadId,
                  file.path,
                ),
              }
            : {}),
          ...(retryFor(file) ? { automaticRetryRef: retryFor(file) } : {}),
          ...(!retryFor(file) && file.reason ? { reason: file.reason } : {}),
        })),
      });
    } catch (err) {
      // A storage listing failure must not hide the submission itself. The row
      // proves they sent something, which is the more important fact, so the
      // arrival still goes back with whatever names we could read.
      stateReadFailed = true;
      console.error(
        "[upload] CIS file listing failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  if (files.length === 0 && !stateReadFailed) return null;
  return {
    files,
    uploads,
    receivedAt,
    ...(stateReadFailed ? { stateReadFailed: true } : {}),
    ...(processingActive ? { processingActive: true } : {}),
    ...(processingPauses.length ? { processingPauses } : {}),
  };
}
