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
 * - `listMethodLocks` returns the FIRST-chosen lock PER VEHICLE — the lock is
 *   that vehicle's *original* choice, and a later row is history, not a
 *   permitted override (see lib/live-questions/method-lock.ts for why the
 *   switch is forbidden, and why the key is the vehicle rather than the person).
 *
 * `vehicles` is the one table here that is NOT append-only: a label is a human
 * handle the customer may correct, and correcting it destroys no evidence. It
 * cannot be DELETED, though — a lock points at it (see the migration).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  type ExpenseMethod,
  isVehicleKind,
  type MethodLock,
  type Vehicle,
  type VehicleKind,
} from "./method-lock";
import type { Answer } from "./types";

/** Input to `saveAnswer` — one row of `live_question_answers`. */
export interface SaveAnswerInput {
  leadId: string;
  /** WHO asserted this. The attributable half of the evidence. */
  profileId: string;
  /** The tax year this answer applies to, e.g. "2025/26". */
  taxYear: string;
  answer: Answer;
  /**
   * What the answer was ABOUT — a digest of the group's sorted transaction ids
   * (see lib/expense-form/scope.ts `scopeDigest(lineKeys(group.lines))`).
   * Null for a case-level answer (turnover, disposal) that has no group, and
   * for a caller that does not know. Null re-asks — see that module's
   * `scopeStillCovers`, and the migration this column was added by
   * (20260908130000) for the defect it closes.
   */
  scopeDigest?: string | null;
  /** Diagnostic line count matching `scopeDigest`. Never used for a decision. */
  scopeLineCount?: number | null;
  /** The expense-form rule version in force when the answer was given, e.g. "3.3". */
  ruleVersion?: string | null;
}

export interface LiveQuestionStore {
  /** The current answer to every question asked on this lead — latest wins. */
  listAnswers(leadId: string): Promise<readonly Answer[]>;
  /**
   * The recorded scope of each CURRENT answer, keyed by question id — the read
   * side of the scope columns Task 12/13 added and stamped. `buildExpenseForm`
   * (lib/expense-form/build.ts) uses this to tell a group-scoped answer that
   * still covers its group from one a later upload has silently outgrown.
   *
   * A SEPARATE METHOD rather than a change to `listAnswers`' return type,
   * which would break every existing caller for the sake of one. `null` means
   * the answer predates the scope columns (still re-asks — see
   * lib/expense-form/scope.ts `scopeStillCovers`); an ABSENT key means no
   * answer exists at all. Collapsing those two would silently keep the
   * widening defect alive for every pre-existing row.
   *
   * MUST agree with `listAnswers` about which row is "current" per
   * `(lead_id, question_id)` — same latest-wins ordering
   * (`answered_at desc, seq desc`) — or an answer could be applied while a
   * different row's scope is consulted.
   *
   * ⚠️ `null` MEANS THE READ FAILED, and every caller must refuse rather than
   * carry on. It used to log and return an EMPTY MAP, which `splitByScope`
   * reads as "no scope information about any answer" — i.e. every answer in
   * scope — so a Supabase blip silently reopened the widening defect for that
   * render, on the very screen whose figure gets authorised. An empty map is
   * a legitimate answer ("this lead has no answers"); a failed read is not,
   * and the two must not share a value.
   */
  listAnswerScopes(
    leadId: string,
  ): Promise<ReadonlyMap<string, string | null> | null>;
  saveAnswer(input: SaveAnswerInput): Promise<boolean>;
  /**
   * The original mileage-vs-actuals choice for each of this person's vehicles.
   * One entry per vehicle that has ever been chosen for; empty if never asked.
   */
  listMethodLocks(profileId: string): Promise<readonly MethodLock[]>;
  saveMethodLock(profileId: string, lock: MethodLock): Promise<boolean>;
  /** Every vehicle this person has declared, in the order they declared them. */
  listVehicles(profileId: string): Promise<readonly Vehicle[]>;
  /**
   * Create a vehicle and return it WITH ITS SERVER-MINTED ID.
   *
   * The id is minted here and never accepted from a request body: the method
   * lock hangs off it, so a client-supplied id would let one customer's choice
   * be recorded against another customer's vehicle.
   */
  createVehicle(
    profileId: string,
    label: string,
    kind: VehicleKind,
  ): Promise<Vehicle | null>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev, wiring up the UI, and tests; replaced by Supabase when
 * configured. A factory (not a singleton) so tests get an isolated store.
 */
class MemoryLiveQuestionStore implements LiveQuestionStore {
  private answers: (SaveAnswerInput & { answeredAt: string })[] = [];
  private locks: (MethodLock & { profileId: string })[] = [];
  private vehicles: (Vehicle & { profileId: string })[] = [];

  async saveAnswer(input: SaveAnswerInput): Promise<boolean> {
    // Normalise an omitted (undefined) scope field to explicit `null` at write
    // time, mirroring the Supabase path — an unset field must read back as
    // null, never as an empty string or as undefined (which a caller could
    // mistake for "field not present" rather than "no scope given").
    this.answers.push({
      ...input,
      scopeDigest: input.scopeDigest ?? null,
      scopeLineCount: input.scopeLineCount ?? null,
      ruleVersion: input.ruleVersion ?? null,
      answeredAt: new Date().toISOString(),
    });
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

  // Never returns null: an in-memory walk has no read to fail, so "the scopes
  // could not be read" is a state this implementation cannot be in.
  async listAnswerScopes(
    leadId: string,
  ): Promise<ReadonlyMap<string, string | null>> {
    // SAME walk as listAnswers above (newest-first, first sighting per
    // question_id) — the two must agree about which row is current, or an
    // answer could be applied while a different row's scope is consulted.
    const seen = new Set<string>();
    const scopes = new Map<string, string | null>();
    for (let i = this.answers.length - 1; i >= 0; i--) {
      const row = this.answers[i];
      if (row.leadId !== leadId) continue;
      if (seen.has(row.answer.questionId)) continue;
      seen.add(row.answer.questionId);
      scopes.set(row.answer.questionId, row.scopeDigest ?? null);
    }
    return scopes;
  }

  async saveMethodLock(profileId: string, lock: MethodLock): Promise<boolean> {
    this.locks.push({ ...lock, profileId });
    return true;
  }

  async listMethodLocks(profileId: string): Promise<readonly MethodLock[]> {
    // EARLIEST PER VEHICLE by chosenAt, NOT insertion order. chosenAt is
    // caller-supplied (unlike answeredAt above, which this stub stamps itself),
    // so a backfill or a retried request can save locks out of chronological
    // order — this must still agree with the Supabase path's
    // `order(chosen_at, asc)` + first-sighting reduction, or the two
    // implementations drift.
    const earliest = new Map<string, MethodLock>();
    for (const row of this.locks) {
      if (row.profileId !== profileId) continue;
      const { profileId: _profileId, ...lock } = row;
      const seen = earliest.get(lock.vehicleId);
      if (!seen || lock.chosenAt < seen.chosenAt) {
        earliest.set(lock.vehicleId, lock);
      }
    }
    return [...earliest.values()];
  }

  async listVehicles(profileId: string): Promise<readonly Vehicle[]> {
    return this.vehicles
      .filter((v) => v.profileId === profileId)
      .map(({ profileId: _profileId, ...vehicle }) => vehicle);
  }

  async createVehicle(
    profileId: string,
    label: string,
    kind: VehicleKind,
  ): Promise<Vehicle> {
    const vehicle = { id: crypto.randomUUID(), label, kind };
    this.vehicles.push({ ...vehicle, profileId });
    return vehicle;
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

  async listAnswerScopes(
    leadId: string,
  ): Promise<ReadonlyMap<string, string | null> | null> {
    // SAME query shape and SAME ordering as listAnswers above — the two must
    // resolve "which row is current" identically, or a group's answer could
    // be applied while a stale (or a different current) row's scope decides
    // whether it still counts.
    const { data, error } = await this.client
      .from("live_question_answers")
      .select("question_id, scope_digest")
      .eq("lead_id", leadId)
      .order("answered_at", { ascending: false })
      .order("seq", { ascending: false });

    if (error) {
      console.error(
        "[live-questions] answer scopes select failed",
        error.message,
      );
      // ⚠️ NULL, NEVER AN EMPTY MAP. An empty map means "this lead has no
      // answers", which `splitByScope` correctly reads as nothing to filter —
      // so returning one on a failed read would treat every stored answer as
      // still in scope and silently reopen the claim-widening defect for that
      // render. The callers refuse instead (a retry card on the page, a 503 on
      // the authorise route).
      return null;
    }

    // Latest-per-question, same reduction as listAnswers: keep the first
    // (newest) sighting of each question_id. `scope_digest` reads back as
    // `null` both for a genuinely case-level answer and for one saved before
    // these columns existed — `scopeStillCovers` treats both the same way
    // (re-ask), so no further distinction is made here.
    const seen = new Set<string>();
    const scopes = new Map<string, string | null>();
    for (const row of data ?? []) {
      if (seen.has(row.question_id)) continue;
      seen.add(row.question_id);
      scopes.set(row.question_id, row.scope_digest ?? null);
    }
    return scopes;
  }

  async saveAnswer(input: SaveAnswerInput): Promise<boolean> {
    const { error } = await this.client.from("live_question_answers").insert({
      lead_id: input.leadId,
      profile_id: input.profileId,
      question_id: input.answer.questionId,
      kind: input.answer.kind,
      answer: input.answer,
      tax_year: input.taxYear,
      // Explicit `null` (never an omitted key or an empty string) when a
      // caller doesn't know the scope — see the migration
      // (20260908130000_live_question_answers_scope.sql) for why NULL is the
      // one value that means "re-ask": an empty string would compare unequal
      // to every future digest and re-ask forever too, but for a different,
      // harder-to-spot reason than the defect this column exists to close.
      scope_digest: input.scopeDigest ?? null,
      scope_line_count: input.scopeLineCount ?? null,
      rule_version: input.ruleVersion ?? null,
    });

    if (error) {
      console.error("[live-questions] answer insert failed", error.message);
      return false;
    }
    return true;
  }

  async listMethodLocks(profileId: string): Promise<readonly MethodLock[]> {
    // Rows arrive OLDEST FIRST, and the first sighting of each vehicle wins —
    // that vehicle's original choice. A later row is history, not a permitted
    // override (see method-lock.ts). `.limit(1)` is gone deliberately: under the
    // per-person key one row was the whole answer, but a person may now hold one
    // lock per vehicle, and taking the first row alone would hand a two-van
    // subbie whichever method he happened to choose first for BOTH vans.
    const { data, error } = await this.client
      .from("expense_method_locks")
      .select("vehicle_id, method, first_tax_year, chosen_at")
      .eq("profile_id", profileId)
      .order("chosen_at", { ascending: true });

    if (error) {
      console.error(
        "[live-questions] method lock select failed",
        error.message,
      );
      return [];
    }

    const earliest = new Map<string, MethodLock>();
    for (const row of data ?? []) {
      if (earliest.has(row.vehicle_id)) continue;
      earliest.set(row.vehicle_id, {
        vehicleId: row.vehicle_id,
        method: row.method as ExpenseMethod,
        firstTaxYear: row.first_tax_year,
        chosenAt: row.chosen_at,
      });
    }
    return [...earliest.values()];
  }

  async saveMethodLock(profileId: string, lock: MethodLock): Promise<boolean> {
    const { error } = await this.client.from("expense_method_locks").insert({
      profile_id: profileId,
      vehicle_id: lock.vehicleId,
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

  async listVehicles(profileId: string): Promise<readonly Vehicle[]> {
    const { data, error } = await this.client
      .from("vehicles")
      .select("id, label, kind")
      .eq("profile_id", profileId)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[live-questions] vehicles select failed", error.message);
      return [];
    }
    // The `vehicles_kind_check` constraint means row.kind can only ever be one
    // of the three values, so this fallback should be unreachable — but if it
    // is ever wrong (a future migration, a manual edit), 'van' is the ONLY safe
    // guess: it can under-claim (deny a real car its capital allowance) but can
    // never over-claim (grant one to a van), the same conservative direction
    // 20260814120000 backfilled the fused `car_van` value to. 'car' risks the
    // opposite, over-claiming direction this product must never take, and
    // `undefined` would type-lie its way into recompute.
    return (data ?? []).map((row) => ({
      id: row.id,
      label: row.label,
      kind: isVehicleKind(row.kind) ? row.kind : "van",
    }));
  }

  async createVehicle(
    profileId: string,
    label: string,
    kind: VehicleKind,
  ): Promise<Vehicle | null> {
    // `select().single()` so the DEFAULT-generated id comes back — it is the key
    // the method lock is written against, and inventing one here would defeat
    // the point of minting it server-side.
    const { data, error } = await this.client
      .from("vehicles")
      .insert({ profile_id: profileId, label, kind })
      .select("id, label, kind")
      .single();

    if (error || !data) {
      console.error("[live-questions] vehicle insert failed", error?.message);
      return null;
    }
    return {
      id: data.id,
      label: data.label,
      // Same conservative fallback as listVehicles above — should be
      // unreachable given the CHECK constraint, but 'van' is the only
      // direction that cannot over-claim if it is ever hit.
      kind: isVehicleKind(data.kind) ? data.kind : "van",
    };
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
