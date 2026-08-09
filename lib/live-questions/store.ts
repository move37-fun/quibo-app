/**
 * Live-questions persistence: the customer's answers, and the mileage-vs-actuals
 * method lock.
 *
 * Everything that reads or writes those two append-only tables goes through
 * `LiveQuestionStore`. Use `getLiveQuestionStore()` (server-side) to get the
 * right implementation: a Supabase-backed store when the environment is
 * configured, otherwise the in-memory stub (local dev / tests). Call sites
 * never branch on the implementation — mirrors lib/leads/store.ts exactly.
 *
 * Both tables are append-only (DB-trigger-enforced — see the migrations):
 * re-answering, or re-choosing a method, writes a NEW row rather than
 * replacing one. That is what makes each row usable as HMRC-enquiry evidence,
 * but it means "the current value" is never just "the row" — it's a specific
 * row picked out of the history, and which end of the history differs by table:
 *
 * - `listAnswers` returns the LATEST answer per `question_id` — re-answering
 *   supersedes what came before.
 * - `getMethodLock` returns the FIRST-chosen lock — the lock is the person's
 *   *original* choice, and a later row is history, not a permitted override
 *   (see lib/live-questions/method-lock.ts for why the switch is forbidden).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { ExpenseMethod, MethodLock } from "./method-lock";
import type { Answer } from "./types";

/** Input to `saveAnswer` — one row of `live_question_answers`. */
export interface SaveAnswerInput {
  leadId: string;
  /** WHO asserted this. The attributable half of the evidence. */
  profileId: string;
  /** The tax year this answer applies to, e.g. "2025/26". */
  taxYear: string;
  answer: Answer;
}

export interface LiveQuestionStore {
  /** The current answer to every question asked on this lead — latest wins. */
  listAnswers(leadId: string): Promise<readonly Answer[]>;
  saveAnswer(input: SaveAnswerInput): Promise<boolean>;
  /** The person's original mileage-vs-actuals choice, or null if never asked. */
  getMethodLock(profileId: string): Promise<MethodLock | null>;
  saveMethodLock(profileId: string, lock: MethodLock): Promise<boolean>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev, wiring up the UI, and tests; replaced by Supabase when
 * configured. A factory (not a singleton) so tests get an isolated store.
 */
class MemoryLiveQuestionStore implements LiveQuestionStore {
  private answers: (SaveAnswerInput & { answeredAt: string })[] = [];
  private locks: (MethodLock & { profileId: string })[] = [];

  async saveAnswer(input: SaveAnswerInput): Promise<boolean> {
    this.answers.push({ ...input, answeredAt: new Date().toISOString() });
    return true;
  }

  async listAnswers(leadId: string): Promise<readonly Answer[]> {
    // Latest-per-question: walk the array newest-first (reverse insertion
    // order) and keep only the first sighting of each question_id. Insertion
    // order is used rather than comparing `answeredAt` strings because two
    // saves in the same test (or the same millisecond) can share a timestamp;
    // append order is always unambiguous — the in-memory analogue of the
    // Supabase path's `seq` tie-break (see the migration).
    const seen = new Set<string>();
    const answers: Answer[] = [];
    for (let i = this.answers.length - 1; i >= 0; i--) {
      const row = this.answers[i];
      if (row.leadId !== leadId) continue;
      if (seen.has(row.answer.questionId)) continue;
      seen.add(row.answer.questionId);
      answers.push(row.answer);
    }
    return answers;
  }

  async saveMethodLock(profileId: string, lock: MethodLock): Promise<boolean> {
    this.locks.push({ ...lock, profileId });
    return true;
  }

  async getMethodLock(profileId: string): Promise<MethodLock | null> {
    const rows = this.locks.filter((l) => l.profileId === profileId);
    if (rows.length === 0) return null;
    // EARLIEST by chosenAt, NOT insertion order. chosenAt is caller-supplied
    // (unlike answeredAt above, which this stub stamps itself), so a backfill
    // or a retried request can save locks out of chronological order — this
    // must still agree with the Supabase path's
    // `order(chosen_at, asc).limit(1)`, or the two implementations drift.
    const earliest = rows.reduce((a, b) => (b.chosenAt < a.chosenAt ? b : a));
    const { profileId: _profileId, ...lock } = earliest;
    return lock;
  }
}

/** Build an isolated in-memory store — used directly by tests. */
export function createInMemoryLiveQuestionStore(): LiveQuestionStore {
  return new MemoryLiveQuestionStore();
}

const memoryLiveQuestionStore: LiveQuestionStore =
  createInMemoryLiveQuestionStore();

/**
 * Supabase-backed store. Reads/writes `live_question_answers` and
 * `expense_method_locks` using the service-role client (RLS-bypassing), so it
 * must only run server-side.
 */
export class SupabaseLiveQuestionStore implements LiveQuestionStore {
  constructor(private readonly client: SupabaseClient) {}

  async listAnswers(leadId: string): Promise<readonly Answer[]> {
    const { data, error } = await this.client
      .from("live_question_answers")
      .select("question_id, answer, answered_at")
      .eq("lead_id", leadId)
      // `seq` (identity column, see the migration) breaks ties on
      // `answered_at` — Postgres gives no ordering guarantee for equal
      // timestamps, and `id` can't serve as the tie-break since it's a
      // random uuid, not monotonic.
      .order("answered_at", { ascending: false })
      .order("seq", { ascending: false });

    if (error) {
      console.error("[live-questions] answers select failed", error.message);
      return [];
    }

    // Latest-per-question: rows arrive newest-first, so keep only the first
    // sighting of each question_id. A window function through PostgREST would
    // need raw SQL; row counts per lead are small, so JS is the simpler
    // correct path (per the brief).
    const seen = new Set<string>();
    const answers: Answer[] = [];
    for (const row of data ?? []) {
      if (seen.has(row.question_id)) continue;
      seen.add(row.question_id);
      answers.push(row.answer as Answer);
    }
    return answers;
  }

  async saveAnswer(input: SaveAnswerInput): Promise<boolean> {
    const { error } = await this.client.from("live_question_answers").insert({
      lead_id: input.leadId,
      profile_id: input.profileId,
      question_id: input.answer.questionId,
      kind: input.answer.kind,
      answer: input.answer,
      tax_year: input.taxYear,
    });

    if (error) {
      console.error("[live-questions] answer insert failed", error.message);
      return false;
    }
    return true;
  }

  async getMethodLock(profileId: string): Promise<MethodLock | null> {
    // FIRST row by chosen_at ASC — the lock is the original choice; a later
    // row is history, not a permitted override (see method-lock.ts).
    const { data, error } = await this.client
      .from("expense_method_locks")
      .select("method, first_tax_year, chosen_at")
      .eq("profile_id", profileId)
      .order("chosen_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error(
        "[live-questions] method lock select failed",
        error.message,
      );
      return null;
    }
    if (!data) return null;

    return {
      method: data.method as ExpenseMethod,
      firstTaxYear: data.first_tax_year,
      chosenAt: data.chosen_at,
    };
  }

  async saveMethodLock(profileId: string, lock: MethodLock): Promise<boolean> {
    const { error } = await this.client.from("expense_method_locks").insert({
      profile_id: profileId,
      method: lock.method,
      first_tax_year: lock.firstTaxYear,
      chosen_at: lock.chosenAt,
    });

    if (error) {
      console.error(
        "[live-questions] method lock insert failed",
        error.message,
      );
      return false;
    }
    return true;
  }
}

/**
 * Return the active live-questions store for the current environment
 * (server-side only). Supabase when configured; the in-memory stub otherwise
 * (so local dev and tests work with no database).
 */
export function getLiveQuestionStore(): LiveQuestionStore {
  const client = getServiceSupabase();
  return client
    ? new SupabaseLiveQuestionStore(client)
    : memoryLiveQuestionStore;
}
