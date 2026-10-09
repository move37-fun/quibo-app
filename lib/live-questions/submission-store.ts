import type { SupabaseClient } from "@supabase/supabase-js";
import type { SaveDispositionInput } from "@/lib/dispositions/store";
import {
  appendSubmission,
  type QuestionSubmission,
  readSubmissions,
  type SubmissionEntry,
} from "@/lib/question-submissions/store";
import {
  type ExpenseMethod,
  isVehicleKind,
  type MethodLock,
  type Vehicle,
  type VehicleKind,
} from "./method-lock";
import { type ArtefactOwner, ownerColumn, ownerColumns } from "./owner";
import type { LiveQuestionStore, SaveAnswerInput } from "./store";
import type { Answer } from "./types";

function answerEntries(rows: readonly QuestionSubmission[]) {
  const latest = new Map<
    string,
    Extract<SubmissionEntry, { type: "answer" }>
  >();
  for (const row of rows) {
    for (const entry of row.entries) {
      if (entry.type === "clear" && entry.target === "answer") {
        latest.delete(entry.questionId);
        continue;
      }
      if (
        entry.type === "answer" &&
        typeof entry.questionId === "string" &&
        entry.answer &&
        typeof entry.answer === "object" &&
        entry.answer.questionId === entry.questionId &&
        typeof entry.answer.kind === "string"
      )
        latest.set(entry.questionId, entry);
    }
  }
  return latest;
}

async function ownerRows(
  client: SupabaseClient,
  owner: ArtefactOwner,
): Promise<readonly QuestionSubmission[] | null> {
  if (owner.kind === "lead") return readSubmissions(client, owner.leadId);
  const { data, error } = await client
    .from("leads")
    .select("id")
    .eq("verified_profile_id", owner.profileId);
  if (error) return null;
  const rows = await Promise.all(
    (data ?? []).map((lead) => readSubmissions(client, lead.id)),
  );
  if (rows.some((row) => row === null)) return null;
  return rows.flatMap((row) => row ?? []).sort((a, b) => a.seq - b.seq);
}

/** Projection of the single JSON event history onto the existing question API. */
export class SupabaseLiveQuestionStore implements LiveQuestionStore {
  constructor(private readonly client: SupabaseClient) {}

  private async answersFor(leadId: string) {
    const rows = await readSubmissions(this.client, leadId);
    if (rows === null) throw new Error("question submissions unavailable");
    return answerEntries(rows);
  }

  async listAnswers(leadId: string): Promise<readonly Answer[]> {
    const latest = await this.answersFor(leadId);
    return [...latest.values()].map((entry) => entry.answer as Answer);
  }

  async listAnswerScopes(
    leadId: string,
  ): Promise<ReadonlyMap<string, string | null> | null> {
    try {
      const latest = await this.answersFor(leadId);
      return new Map(
        [...latest.entries()].map(([id, entry]) => [id, entry.scopeDigest]),
      );
    } catch {
      return null;
    }
  }

  async saveAnswer(input: SaveAnswerInput): Promise<boolean> {
    return this.saveAnswers([input]);
  }

  async saveAnswers(inputs: readonly SaveAnswerInput[]): Promise<boolean> {
    if (inputs.length === 0) return true;
    const first = inputs[0];
    if (
      inputs.some(
        (input) =>
          input.leadId !== first.leadId ||
          input.profileId !== first.profileId ||
          input.taxYear !== first.taxYear ||
          input.returnRevisionId !== first.returnRevisionId,
      ) ||
      new Set(inputs.map((input) => input.answer.questionId)).size !==
        inputs.length
    )
      return false;
    return appendSubmission(this.client, {
      leadId: first.leadId,
      profileId: first.profileId,
      taxYear: first.taxYear,
      source: "questions",
      ...(first.returnRevisionId
        ? { returnRevisionId: first.returnRevisionId }
        : {}),
      entries: inputs.map((input) => ({
        type: "answer",
        questionId: input.answer.questionId,
        answer: input.answer,
        prompt: input.prompt ?? null,
        questionVersion: input.questionVersion ?? null,
        choices: input.choices ?? null,
        scopeDigest: input.scopeDigest ?? null,
        scopeLineCount: input.scopeLineCount ?? null,
        ruleVersion: input.ruleVersion ?? null,
      })),
    });
  }

  async saveAnswersWithDispositions(
    inputs: readonly SaveAnswerInput[],
    dispositions: readonly SaveDispositionInput[],
  ): Promise<boolean> {
    if (inputs.length === 0) return false;
    const first = inputs[0];
    if (
      inputs.some(
        (input) =>
          input.leadId !== first.leadId ||
          input.profileId !== first.profileId ||
          input.taxYear !== first.taxYear ||
          input.returnRevisionId !== first.returnRevisionId,
      ) ||
      dispositions.some(
        (input) =>
          input.leadId !== first.leadId ||
          input.profileId !== first.profileId ||
          input.returnRevisionId !== first.returnRevisionId,
      )
    )
      return false;
    return appendSubmission(this.client, {
      leadId: first.leadId,
      profileId: first.profileId,
      taxYear: first.taxYear,
      source: "questions",
      ...(first.returnRevisionId
        ? { returnRevisionId: first.returnRevisionId }
        : {}),
      entries: [
        ...inputs.map((input) => ({
          type: "answer" as const,
          questionId: input.answer.questionId,
          answer: input.answer,
          prompt: input.prompt ?? null,
          questionVersion: input.questionVersion ?? null,
          choices: input.choices ?? null,
          scopeDigest: input.scopeDigest ?? null,
          scopeLineCount: input.scopeLineCount ?? null,
          ruleVersion: input.ruleVersion ?? null,
        })),
        ...dispositions.map((input) => ({
          type: "disposition" as const,
          lineKey: input.lineKey,
          batchId: input.batchId,
          merchantKey: input.merchantKey,
          category: input.category,
          workUsePercent: input.workUsePercent,
          exclusionReason: input.exclusionReason,
          decidedBy: input.decidedBy,
          ruleVersion: input.ruleVersion,
        })),
      ],
    });
  }

  async listMethodLocks(owner: ArtefactOwner): Promise<readonly MethodLock[]> {
    const rows = await ownerRows(this.client, owner);
    if (rows === null) throw new Error("method choice history unavailable");
    const earliest = new Map<string, MethodLock>();
    for (const row of rows) {
      for (const entry of row.entries) {
        const answer = entry.type === "answer" ? entry.answer : null;
        const method =
          entry.type === "method_lock"
            ? entry.method
            : answer?.kind === "motor_method"
              ? answer.method
              : null;
        const vehicleId =
          entry.type === "method_lock"
            ? entry.vehicleId
            : answer?.kind === "motor_method"
              ? answer.vehicleId
              : null;
        if (
          typeof vehicleId !== "string" ||
          (method !== "mileage" && method !== "actuals") ||
          earliest.has(vehicleId)
        )
          continue;
        earliest.set(vehicleId, {
          vehicleId,
          method: method as ExpenseMethod,
          firstTaxYear:
            entry.type === "method_lock"
              ? entry.firstTaxYear
              : (row.taxYear ?? ""),
          chosenAt:
            entry.type === "method_lock" ? entry.chosenAt : row.submittedAt,
        });
      }
    }
    return [...earliest.values()];
  }

  async saveMethodLock(
    owner: ArtefactOwner,
    lock: MethodLock,
  ): Promise<boolean> {
    // Compatibility with callers that explicitly save a lock. New question
    // writes derive it from motor_method in the same submission instead.
    const leadId = owner.kind === "lead" ? owner.leadId : null;
    if (!leadId) return false;
    return appendSubmission(this.client, {
      leadId,
      profileId: null,
      taxYear: lock.firstTaxYear,
      source: "questions",
      entries: [{ type: "method_lock", ...lock }],
    });
  }

  async listVehicles(owner: ArtefactOwner): Promise<readonly Vehicle[]> {
    // Keep the original upload link tied to vehicles declared on its lead even
    // after verified adoption moves their registry owner to the profile.
    const scope =
      owner.kind === "lead"
        ? { column: "created_lead_id", value: owner.leadId }
        : ownerColumn(owner);
    const { data, error } = await this.client
      .from("vehicles")
      .select("id, created_lead_id")
      .eq(scope.column, scope.value)
      .order("created_at", { ascending: true });
    if (error) throw new Error("vehicle registry unavailable");
    const rows = await ownerRows(this.client, owner);
    if (rows === null) throw new Error("vehicle responses unavailable");
    const descriptions = new Map<string, Vehicle>();
    for (const row of rows) {
      for (const entry of row.entries) {
        if (entry.type === "vehicle" && isVehicleKind(entry.kind)) {
          descriptions.set(entry.vehicleId, {
            id: entry.vehicleId,
            label: entry.label,
            kind: entry.kind,
          });
        }
        if (entry.type === "answer" && entry.answer.kind === "vehicle_roster") {
          const roster = entry.answer.vehicles;
          if (!Array.isArray(roster)) continue;
          for (const vehicle of roster) {
            if (
              vehicle &&
              typeof vehicle === "object" &&
              typeof vehicle.id === "string" &&
              typeof vehicle.label === "string" &&
              isVehicleKind(vehicle.kind)
            )
              descriptions.set(vehicle.id, vehicle as Vehicle);
          }
        }
      }
    }
    return (data ?? []).map((vehicle) => {
      const description = descriptions.get(vehicle.id);
      if (!description) throw new Error("vehicle description unavailable");
      return description;
    });
  }

  async createVehicle(
    owner: ArtefactOwner,
    label: string,
    kind: VehicleKind,
    leadId?: string,
    taxYear?: string,
    returnRevisionId?: string,
  ): Promise<Vehicle | null> {
    const caseId = leadId ?? (owner.kind === "lead" ? owner.leadId : null);
    if (!caseId || !isVehicleKind(kind)) return null;
    const { data, error } = await this.client.rpc(
      "create_vehicle_with_submission",
      {
        p_lead_id: caseId,
        p_profile_id: owner.kind === "profile" ? owner.profileId : null,
        p_label: label,
        p_kind: kind,
        p_tax_year: taxYear ?? null,
        ...(returnRevisionId ? { p_return_revision_id: returnRevisionId } : {}),
      },
    );
    if (error || typeof data !== "string") {
      console.error("[questions] vehicle creation failed", error?.message);
      return null;
    }
    return { id: data, label, kind };
  }

  async promoteLeadArtefacts(
    leadId: string,
    profileId: string,
  ): Promise<boolean> {
    const { data: ownerRows, error: ownerError } = await this.client
      .from("leads")
      .update({ verified_profile_id: profileId })
      .eq("id", leadId)
      .or(`verified_profile_id.is.null,verified_profile_id.eq.${profileId}`)
      .select("id");
    if (ownerError || ownerRows?.length !== 1) return false;
    const { error } = await this.client
      .from("vehicles")
      .update({ ...ownerColumns({ kind: "profile", profileId }) })
      .eq("lead_id", leadId);
    return !error;
  }
}
