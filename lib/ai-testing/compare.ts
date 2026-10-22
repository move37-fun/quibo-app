import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/admin/session";
import { loadRunResults } from "./results";
import { TestRunError } from "./runs";

export interface FieldChange {
  path: string;
  before: unknown;
  after: unknown;
  changed: boolean;
}

function flatten(
  value: unknown,
  prefix = "",
  out = new Map<string, unknown>(),
): Map<string, unknown> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries())
      flatten(item, `${prefix}[${index}]`, out);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value))
      flatten(item, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out.set(prefix, value);
  }
  return out;
}

function changes(before: unknown, after: unknown): FieldChange[] {
  const left = flatten(before);
  const right = flatten(after);
  return [...new Set([...left.keys(), ...right.keys()])].sort().map((path) => ({
    path,
    before: left.get(path) ?? null,
    after: right.get(path) ?? null,
    changed:
      JSON.stringify(left.get(path) ?? null) !==
      JSON.stringify(right.get(path) ?? null),
  }));
}

/** A behavioral diff of saved, same-case evidence; no correctness or accuracy score. */
export async function compareRuns(
  client: SupabaseClient,
  leftId: string,
  rightId: string,
  actor: Profile,
) {
  if (leftId === rightId) throw new TestRunError("invalid");
  const [left, right] = await Promise.all([
    loadRunResults(client, leftId, actor),
    loadRunResults(client, rightId, actor),
  ]);
  if (
    left.run.testLeadId !== right.run.testLeadId ||
    JSON.stringify(left.run.manifest) !== JSON.stringify(right.run.manifest)
  )
    throw new TestRunError("conflict");
  const files = left.files.map((before, index) => {
    const after = right.files[index];
    return {
      documentId: before.document.documentId,
      beforeOutcome: before.outcome,
      afterOutcome: after.outcome,
      beforeCode: before.code,
      afterCode: after.code,
      fields: changes(before.parsed, after.parsed),
    };
  });
  const key = (proposal: { batchId: string; merchantKey: string }) =>
    `${proposal.batchId}\u0000${proposal.merchantKey}`;
  const leftProposals = new Map(
    left.proposals.map((proposal) => [key(proposal), proposal]),
  );
  const rightProposals = new Map(
    right.proposals.map((proposal) => [key(proposal), proposal]),
  );
  const proposals = [
    ...new Set([...leftProposals.keys(), ...rightProposals.keys()]),
  ]
    .sort()
    .map((merchant) => ({
      merchant,
      fields: changes(
        leftProposals.get(merchant) ?? null,
        rightProposals.get(merchant) ?? null,
      ),
    }));
  return {
    testLeadId: left.run.testLeadId,
    leftRunId: left.run.id,
    rightRunId: right.run.id,
    files,
    proposals,
    summary: {
      changedFields:
        files.reduce(
          (sum, file) => sum + file.fields.filter((f) => f.changed).length,
          0,
        ) +
        proposals.reduce(
          (sum, group) => sum + group.fields.filter((f) => f.changed).length,
          0,
        ),
      comparedFiles: files.length,
      comparedGroups: proposals.length,
    },
  };
}
