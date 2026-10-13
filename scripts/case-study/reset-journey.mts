/**
 * Remove active documents for the hero lead, so a seed run can start clean.
 *
 * Scoped to the hero fixture lead and nothing else: the staging project is shared, and a
 * delete that took a lead id from argv would be one typo away from destroying a
 * colleague's test case.
 *
 *   reset-journey.mts --all            remove every active document for the hero
 *   reset-journey.mts <batchId> …      remove documents in the named batches
 */
import { HERO, serviceClient } from "./cohort.mjs";
import { loadEnv } from "./env.mjs";

const sb = serviceClient(loadEnv());
const { data: lead } = await sb
  .from("leads")
  .select("id")
  .eq("email", HERO.email)
  .single();
if (!lead) throw new Error(`hero lead ${HERO.email} not found`);

const args = process.argv.slice(2);
const { data: owned } = await sb
  .from("document_batches")
  .select("id,intake_kind")
  .eq("lead_id", lead.id);

const targets = args.includes("--all")
  ? (owned ?? []).map((b) => b.id)
  : args.filter((a) => (owned ?? []).some((b) => b.id === a));

const rejected = args.filter((a) => a !== "--all" && !targets.includes(a));
if (rejected.length) {
  throw new Error(
    `refusing: ${rejected.join(", ")} do not belong to the hero lead`,
  );
}

/** Keep append-only readings and use the same canonical removal as customers. */
let removed = 0;
for (const id of targets) {
  const { data: docs, error: readError } = await sb
    .from("documents")
    .select("id")
    .eq("batch_id", id)
    .eq("lead_id", lead.id);
  if (readError) throw new Error(`inventory of ${id}: ${readError.message}`);
  for (const document of docs ?? []) {
    // Earlier removals can move the remaining files into a replacement batch.
    const { data: current, error } = await sb
      .from("documents")
      .select(
        "batch_id,storage_bucket,storage_path,removed_at,batch:document_batches!documents_batch_id_fkey(upload_link_id)",
      )
      .eq("id", document.id)
      .eq("lead_id", lead.id)
      .single();
    if (error || !current)
      throw new Error(`document ${document.id} is unavailable`);
    if (!current.removed_at) {
      const batch = Array.isArray(current.batch)
        ? current.batch[0]
        : current.batch;
      const targetId =
        current.storage_bucket === "cis-statements"
          ? batch?.upload_link_id
          : current.batch_id;
      if (!targetId)
        throw new Error(`document ${document.id} has no removal target`);
      const result = await sb.rpc("remove_canonical_customer_document", {
        p_lead_id: lead.id,
        p_bucket: current.storage_bucket,
        p_target_id: targetId,
        p_path: current.storage_path,
      });
      if (result.error)
        throw new Error(`removal of ${document.id}: ${result.error.message}`);
    }
    // Retrying also cleans tombstoned objects after an earlier Storage failure.
    const cleanup = await sb.storage
      .from(current.storage_bucket)
      .remove([current.storage_path]);
    if (cleanup.error)
      throw new Error(
        `storage cleanup of ${document.id}: ${cleanup.error.message}`,
      );
    removed++;
  }
}
console.log(
  `${removed} fixture document(s) removed; historical readings retained`,
);
