/**
 * Remove document batches for the hero lead, so a seed run can start clean.
 *
 * Scoped to the hero fixture lead and nothing else: the staging project is shared, and a
 * delete that took a lead id from argv would be one typo away from destroying a
 * colleague's test case.
 *
 *   reset-journey.mts --all            remove every batch for the hero
 *   reset-journey.mts <batchId> …      remove only the named batches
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

/**
 * Child tables that reference a document, deleted before it.
 *
 * Postgres enforces these with foreign keys that are deliberately NOT cascading: the
 * pipeline's history is meant to outlive a careless delete. The harness therefore has to
 * name them, and an unknown one surfaces as a loud FK error rather than silent data loss.
 */
const DOCUMENT_CHILDREN = ["document_parse_attempts", "parsed_statements"];

for (const id of targets) {
  const { data: docs } = await sb
    .from("documents")
    .select("id")
    .eq("batch_id", id);
  const docIds = (docs ?? []).map((d) => d.id);

  for (const child of DOCUMENT_CHILDREN) {
    if (!docIds.length) break;
    const { error } = await sb.from(child).delete().in("document_id", docIds);
    // A table this schema version does not have is not an error worth stopping for.
    if (error && !/does not exist|schema cache|column/i.test(error.message)) {
      throw new Error(`${child} of ${id}: ${error.message}`);
    }
  }

  const { error: docErr } = await sb
    .from("documents")
    .delete()
    .eq("batch_id", id);
  if (docErr) throw new Error(`documents of ${id}: ${docErr.message}`);
  const { error: batchErr } = await sb
    .from("document_batches")
    .delete()
    .eq("id", id);
  if (batchErr) throw new Error(`batch ${id}: ${batchErr.message}`);
  console.log(`removed batch ${id}`);
}
console.log(`${targets.length} batch(es) removed`);
