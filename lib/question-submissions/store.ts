import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * The payload is deliberately an event envelope, not a mirror of today's form.
 * New question kinds can be added without changing the table.
 */
export type SubmissionEntry =
  | {
      type: "clear";
      target: "capture" | "answer";
      questionId: string;
      reason?: string;
    }
  | {
      type: "capture";
      questionId: string;
      value: string | number | boolean;
      prompt: string | null;
      questionVersion: string | null;
      unit?: "GBP_per_month_net_of_CIS" | "GBP" | "GBP_per_year";
    }
  | {
      type: "answer";
      questionId: string;
      answer: Record<string, unknown>;
      prompt?: string | null;
      questionVersion?: string | null;
      choices?: readonly { value: string; label: string }[] | null;
      scopeDigest: string | null;
      scopeLineCount: number | null;
      ruleVersion: string | null;
    }
  | {
      type: "disposition";
      lineKey: string;
      batchId: string;
      merchantKey: string;
      category: string | null;
      workUsePercent: number;
      exclusionReason: string | null;
      decidedBy: "bulk" | "line";
      ruleVersion: string;
    }
  | {
      type: "vehicle";
      vehicleId: string;
      label: string;
      kind: "car" | "van" | "motorcycle";
    }
  | {
      type: "method_lock";
      vehicleId: string;
      method: "mileage" | "actuals";
      firstTaxYear: string;
      chosenAt: string;
    };

export interface QuestionSubmission {
  id: string;
  seq: number;
  leadId: string;
  profileId: string | null;
  taxYear: string | null;
  source: "capture" | "meta_form" | "questions" | "transaction";
  submittedAt: string;
  entries: readonly SubmissionEntry[];
}

export interface AppendSubmissionInput {
  returnRevisionId?: string;
  leadId: string;
  profileId: string | null;
  taxYear: string | null;
  source: QuestionSubmission["source"];
  entries: readonly SubmissionEntry[];
}

const PAGE_SIZE = 500;
const MAX_PAGES = 100;

function decodeRow(row: Record<string, unknown>): QuestionSubmission | null {
  const payload = row.payload;
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    (payload as { version?: unknown }).version !== 1 ||
    !Array.isArray((payload as { entries?: unknown }).entries)
  )
    return null;
  return {
    id: String(row.id),
    seq: Number(row.seq),
    leadId: String(row.lead_id),
    profileId: row.profile_id === null ? null : String(row.profile_id),
    taxYear: row.tax_year === null ? null : String(row.tax_year),
    source: row.source as QuestionSubmission["source"],
    submittedAt: String(row.submitted_at),
    entries: (payload as { entries: SubmissionEntry[] }).entries,
  };
}

/** One service-role read for all question and decision projections. Null means failure. */
export async function readSubmissions(
  client: SupabaseClient,
  leadId: string,
): Promise<readonly QuestionSubmission[] | null> {
  const submissions: QuestionSubmission[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await client
      .from("question_submissions")
      .select(
        "id, seq, lead_id, profile_id, tax_year, source, submitted_at, payload",
      )
      .eq("lead_id", leadId)
      .order("seq", { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) {
      console.error("[questions] submission read failed", error.message);
      return null;
    }
    for (const raw of data ?? []) {
      const row = decodeRow(raw);
      if (!row) {
        console.error("[questions] invalid stored submission");
        return null;
      }
      submissions.push(row);
    }
    if ((data ?? []).length < PAGE_SIZE) return submissions;
  }
  console.error("[questions] submission pagination ceiling reached");
  return null;
}

export async function appendSubmission(
  client: SupabaseClient,
  input: AppendSubmissionInput,
): Promise<boolean> {
  if (input.entries.length === 0) return true;
  const { error } = await client.from("question_submissions").insert({
    lead_id: input.leadId,
    profile_id: input.profileId,
    tax_year: input.taxYear,
    source: input.source,
    payload: { version: 1, entries: input.entries },
    // Omit the additive column for old-schema/unpaid callers during rollout.
    ...(input.returnRevisionId
      ? { return_revision_id: input.returnRevisionId }
      : {}),
  });
  if (error) {
    console.error("[questions] submission write failed", error.message);
    return false;
  }
  return true;
}

export function getQuestionSubmissionClient(): SupabaseClient | null {
  return getServiceSupabase();
}
