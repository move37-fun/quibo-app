import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  RETURN_SCOPE_QUESTION,
  RETURN_SCOPE_QUESTION_VERSIONS,
} from "@/config/return-scope";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  isScopeAnswerView,
  type ReturnScopeAnswer,
  type ReturnScopeAnswerView,
} from "./types";

export interface ScopeAnswerContext {
  leadId: string;
  authorizationId: string;
  taxYear: string;
  profileId: string | null;
  actorKind: "token" | "session" | "receipt";
}
export interface AppendScopeAnswer extends ScopeAnswerContext {
  id: string;
  answer: ReturnScopeAnswer;
  questionVersion: string;
}
export interface ScopeAnswerRecord extends ReturnScopeAnswerView {
  leadId: string;
  authorizationId: string;
  taxYear: string;
  prompt: string;
  description: string;
  questionVersion: string;
}
type AppendResult =
  | { status: "saved"; record: ReturnScopeAnswerView }
  | { status: "conflict" | "unavailable" };

function view(row: Record<string, unknown>): ReturnScopeAnswerView | null {
  const result = {
    id: row.id,
    seq: Number(row.seq),
    answer: row.answer,
    submittedAt: row.submitted_at,
  };
  return isScopeAnswerView(result) ? result : null;
}

/** Dedicated evidence: never updates return figures, submissions or revision sources. */
export class SupabaseReturnScopeStore {
  constructor(private readonly client: SupabaseClient) {}

  async append(input: AppendScopeAnswer): Promise<AppendResult> {
    const question = RETURN_SCOPE_QUESTION_VERSIONS.get(input.questionVersion);
    if (!question) return { status: "conflict" };
    const { data, error } = await this.client
      .from("return_scope_answers")
      .insert({
        id: input.id,
        lead_id: input.leadId,
        authorization_id: input.authorizationId,
        tax_year: input.taxYear,
        profile_id: input.profileId,
        actor_kind: input.actorKind,
        answer: input.answer,
        question_id: question.id,
        question_version: question.version,
        prompt: question.title,
        description: question.description,
        choices: question.choices,
      })
      .select("*")
      .single();
    if (!error && data) {
      const record = view(data);
      return record ? { status: "saved", record } : { status: "unavailable" };
    }
    if (error?.code !== "23505") return { status: "unavailable" };
    // A response may be lost AFTER commit. Never insert a second event for its retry,
    // and never acknowledge a UUID already used for another case, purchase or answer.
    const existing = await this.client
      .from("return_scope_answers")
      .select("*")
      .eq("id", input.id)
      .maybeSingle();
    if (existing.error || !existing.data) return { status: "unavailable" };
    const row = existing.data;
    if (
      row.lead_id !== input.leadId ||
      row.authorization_id !== input.authorizationId ||
      row.tax_year !== input.taxYear ||
      row.answer !== input.answer ||
      row.question_version !== input.questionVersion
    )
      return { status: "conflict" };
    const record = view(row);
    return record ? { status: "saved", record } : { status: "unavailable" };
  }

  async latest(
    context: Pick<ScopeAnswerContext, "leadId" | "authorizationId">,
    questionVersion: string = RETURN_SCOPE_QUESTION.version,
  ): Promise<ReturnScopeAnswerView | null | "unavailable"> {
    const { data, error } = await this.client
      .from("return_scope_answers")
      .select("id, seq, answer, submitted_at")
      .eq("lead_id", context.leadId)
      .eq("authorization_id", context.authorizationId)
      .eq("question_id", RETURN_SCOPE_QUESTION.id)
      .eq("question_version", questionVersion)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();
    return error ? "unavailable" : data ? (view(data) ?? "unavailable") : null;
  }

  /** Admin displays the newest 100 events, with the limit stated in the UI. */
  async history(leadId: string): Promise<ScopeAnswerRecord[] | "unavailable"> {
    const { data, error } = await this.client
      .from("return_scope_answers")
      .select("*")
      .eq("lead_id", leadId)
      .eq("question_id", RETURN_SCOPE_QUESTION.id)
      .order("seq", { ascending: false })
      .limit(100);
    if (error || !data) return "unavailable";
    const rows: ScopeAnswerRecord[] = [];
    for (const row of data) {
      const record = view(row);
      if (!record) return "unavailable";
      rows.push({
        ...record,
        leadId: row.lead_id,
        authorizationId: row.authorization_id,
        taxYear: row.tax_year,
        prompt: row.prompt,
        description: row.description,
        questionVersion: row.question_version,
      });
    }
    return rows;
  }
}

/** Missing database configuration must never produce an in-memory 'saved' acknowledgement. */
export function getReturnScopeStore(): SupabaseReturnScopeStore | null {
  const client = getServiceSupabase();
  return client ? new SupabaseReturnScopeStore(client) : null;
}
