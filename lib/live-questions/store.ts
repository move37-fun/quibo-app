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
 *
 * ⚠️ VEHICLES AND LOCKS ARE OWNED BY EITHER A PROFILE OR A LEAD, never both and
 * never neither — see ./owner.ts. The lead scope exists because
 * `/upload/[token]/questions` lets a subbie answer these questions with no
 * session, and a token proves the CASE rather than the PERSON;
 * `promoteLeadArtefacts` below restores the per-person key the moment a
 * verified session adopts the case. Every read and write of those two tables
 * takes the discriminant, so a query scoped to the wrong owner is a compile
 * error rather than a stranger's roster.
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
import {
  type ArtefactOwner,
  ownerColumn,
  ownerColumns,
  sameOwner,
} from "./owner";
import type { Answer } from "./types";

/** Input to `saveAnswer` — one row of `live_question_answers`. */
export interface SaveAnswerInput {
  leadId: string;
  /**
   * WHO asserted this. The attributable half of the evidence.
   *
   * ⚠️ NULL MEANS "the holder of the upload token minted for `leadId`", with no
   * verified session behind it — the honest reading of what a token actually
   * proves. The row is still fully scoped, because `leadId` above is NOT NULL.
   *
   * ⛔ NEVER BACKFILLED, not even when that customer later signs in and adopts
   * the case. `live_question_answers` is append-only, and stamping a profile
   * onto a row asserted before that identity was proved would be manufacturing
   * attribution after the fact. See the migration
   * 20260911090000_lead_scoped_answer_artefacts.sql.
   */
  profileId: string | null;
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
   * Append several answers as ONE insert.
   *
   * ⚠️ ATOMIC BY CONSTRUCTION, and that is the reason it exists rather than a
   * convenience over `saveAnswer`. The confirm+amount pair behind "Some for
   * work" must not half-land: a stored `confirm{accepted:true}` with no
   * `group_work_amount` is indistinguishable from "All for work"
   * (`priorAnswersForGroup`, lib/expense-form/build.ts), so a partial write
   * claims the group's FULL total from a customer who said only part of it was
   * for work — an over-claim in which every individual figure is real.
   */
  saveAnswers(inputs: readonly SaveAnswerInput[]): Promise<boolean>;
  /**
   * The original mileage-vs-actuals choice for each of this owner's vehicles.
   * One entry per vehicle that has ever been chosen for; empty if never asked.
   *
   * ⚠️ SCOPED TO ONE OWNER, NEVER BOTH. A lead whose artefacts have been
   * promoted holds none of its own — the profile does. Reading the union would
   * be the wrong answer in the one case that matters: a promoted lock and a
   * later lead-scoped one for the same vehicle would both appear, and the
   * earliest-wins reduction would silently pick between two owners' evidence.
   */
  listMethodLocks(owner: ArtefactOwner): Promise<readonly MethodLock[]>;
  saveMethodLock(owner: ArtefactOwner, lock: MethodLock): Promise<boolean>;
  /** Every vehicle this owner has declared, in the order they declared them. */
  listVehicles(owner: ArtefactOwner): Promise<readonly Vehicle[]>;
  /**
   * Create a vehicle and return it WITH ITS SERVER-MINTED ID.
   *
   * The id is minted here and never accepted from a request body: the method
   * lock hangs off it, so a client-supplied id would let one customer's choice
   * be recorded against another customer's vehicle.
   */
  createVehicle(
    owner: ArtefactOwner,
    label: string,
    kind: VehicleKind,
  ): Promise<Vehicle | null>;
  /**
   * Move every lead-scoped vehicle onto `profileId`, and copy each lead-scoped
   * method lock to that profile — the promotion `lib/live-questions/promote.ts`
   * runs when a verified session first adopts the case.
   *
   * ⚠️ VEHICLES MOVE, LOCKS ARE COPIED, and the asymmetry is forced by the
   * schema rather than chosen: `vehicles` permits UPDATE (a label is a human
   * handle), while `expense_method_locks` blocks it outright (append-only).
   * The copy carries the ORIGINAL `chosenAt`, so `listMethodLocks`'
   * earliest-per-vehicle reduction still returns the choice actually made
   * first.
   *
   * ⛔ NEVER OVERWRITES. A vehicle already locked at profile scope keeps that
   * lock and the lead-scoped one is not copied: a lock is permanent evidence
   * and the verified one is the better-attested claim.
   *
   * Idempotent — safe to run on every page load of an adopted case.
   * Returns false only on a write failure, so a caller can decline to render a
   * roster it could not correctly scope.
   */
  promoteLeadArtefacts(leadId: string, profileId: string): Promise<boolean>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev, wiring up the UI, and tests; replaced by Supabase when
 * configured. A factory (not a singleton) so tests get an isolated store.
 */
class MemoryLiveQuestionStore implements LiveQuestionStore {
  private answers: (SaveAnswerInput & { answeredAt: string })[] = [];
  private locks: (MethodLock & { owner: ArtefactOwner })[] = [];
  // `owner` is mutable here because promotion MOVES a vehicle (the Supabase
  // path UPDATEs the row); locks below are only ever appended to.
  private vehicles: (Vehicle & { owner: ArtefactOwner })[] = [];

  // Shared by saveAnswer and saveAnswers so the single- and multi-row paths
  // cannot drift in what they persist. Normalises an omitted (undefined) scope
  // field to explicit `null` at write time, mirroring the Supabase path — an
  // unset field must read back as null, never as an empty string or as
  // undefined (which a caller could mistake for "field not present" rather
  // than "no scope given").
  private toRow(
    input: SaveAnswerInput,
  ): SaveAnswerInput & { answeredAt: string } {
    return {
      ...input,
      scopeDigest: input.scopeDigest ?? null,
      scopeLineCount: input.scopeLineCount ?? null,
      ruleVersion: input.ruleVersion ?? null,
      answeredAt: new Date().toISOString(),
    };
  }

  async saveAnswer(input: SaveAnswerInput): Promise<boolean> {
    this.answers.push(this.toRow(input));
    return true;
  }

  async saveAnswers(inputs: readonly SaveAnswerInput[]): Promise<boolean> {
    // Build every row BEFORE touching `this.answers` — never push as we go —
    // so there is no interleaved state a concurrent read could observe partway
    // through the batch. One synchronous splice lands all rows together or
    // (had building thrown) none at all.
    const rows = inputs.map((input) => this.toRow(input));
    this.answers.push(...rows);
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

  async saveMethodLock(
    owner: ArtefactOwner,
    lock: MethodLock,
  ): Promise<boolean> {
    this.locks.push({ ...lock, owner });
    return true;
  }

  async listMethodLocks(owner: ArtefactOwner): Promise<readonly MethodLock[]> {
    // EARLIEST PER VEHICLE by chosenAt, NOT insertion order. chosenAt is
    // caller-supplied (unlike answeredAt above, which this stub stamps itself),
    // so a backfill or a retried request can save locks out of chronological
    // order — this must still agree with the Supabase path's
    // `order(chosen_at, asc)` + first-sighting reduction, or the two
    // implementations drift.
    const earliest = new Map<string, MethodLock>();
    for (const row of this.locks) {
      if (!sameOwner(row.owner, owner)) continue;
      const { owner: _owner, ...lock } = row;
      const seen = earliest.get(lock.vehicleId);
      if (!seen || lock.chosenAt < seen.chosenAt) {
        earliest.set(lock.vehicleId, lock);
      }
    }
    return [...earliest.values()];
  }

  async listVehicles(owner: ArtefactOwner): Promise<readonly Vehicle[]> {
    return this.vehicles
      .filter((v) => sameOwner(v.owner, owner))
      .map(({ owner: _owner, ...vehicle }) => vehicle);
  }

  async createVehicle(
    owner: ArtefactOwner,
    label: string,
    kind: VehicleKind,
  ): Promise<Vehicle> {
    const vehicle = { id: crypto.randomUUID(), label, kind };
    this.vehicles.push({ ...vehicle, owner });
    return vehicle;
  }

  async promoteLeadArtefacts(
    leadId: string,
    profileId: string,
  ): Promise<boolean> {
    const from: ArtefactOwner = { kind: "lead", leadId };
    const to: ArtefactOwner = { kind: "profile", profileId };

    // Vehicles MOVE — the row's owner is rewritten, mirroring the Supabase
    // UPDATE. Doing this first matters: the lock copies below are only
    // meaningful once the vehicle they point at belongs to the profile.
    for (const vehicle of this.vehicles) {
      if (sameOwner(vehicle.owner, from)) vehicle.owner = to;
    }

    // Locks are COPIED, never moved — expense_method_locks is append-only at
    // the database level, so the Supabase path cannot move one either and the
    // two implementations must agree. The copy keeps the ORIGINAL chosenAt so
    // the earliest-per-vehicle reduction still returns the first real choice.
    //
    // ⛔ A vehicle the profile ALREADY holds a lock for is skipped: the
    // verified lock is the better-attested claim, and a lock is permanent
    // evidence. This is also what makes the whole promotion idempotent — a
    // second run finds the copy it made the first time and copies nothing.
    const alreadyLocked = new Set(
      this.locks
        .filter((row) => sameOwner(row.owner, to))
        .map((row) => row.vehicleId),
    );
    for (const row of [...this.locks]) {
      if (!sameOwner(row.owner, from)) continue;
      if (alreadyLocked.has(row.vehicleId)) continue;
      alreadyLocked.add(row.vehicleId);
      const { owner: _owner, ...lock } = row;
      this.locks.push({ ...lock, owner: to });
    }
    return true;
  }
}

/** Build an isolated in-memory store — used directly by tests. */
export function createInMemoryLiveQuestionStore(): LiveQuestionStore {
  return new MemoryLiveQuestionStore();
}

const memoryLiveQuestionStore: LiveQuestionStore =
  createInMemoryLiveQuestionStore();

/**
 * `live_question_answers` row shape shared by `saveAnswer` and `saveAnswers` —
 * extracted so the single- and multi-row insert paths cannot drift in what
 * they persist (in particular the scope columns: `scopeDigest`,
 * `scopeLineCount` and `ruleVersion`, which must always land as explicit
 * `null` rather than an omitted key or empty string — see the migration
 * 20260908130000_live_question_answers_scope.sql for why NULL is the one
 * value that means "re-ask").
 */
function toRow(input: SaveAnswerInput): Record<string, unknown> {
  return {
    lead_id: input.leadId,
    profile_id: input.profileId,
    question_id: input.answer.questionId,
    kind: input.answer.kind,
    answer: input.answer,
    tax_year: input.taxYear,
    scope_digest: input.scopeDigest ?? null,
    scope_line_count: input.scopeLineCount ?? null,
    rule_version: input.ruleVersion ?? null,
  };
}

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
    const { error } = await this.client
      .from("live_question_answers")
      .insert(toRow(input));

    if (error) {
      console.error("[live-questions] answer insert failed", error.message);
      return false;
    }
    return true;
  }

  async saveAnswers(inputs: readonly SaveAnswerInput[]): Promise<boolean> {
    // ONE `.insert(rows)` call with the whole array — a single Postgres
    // statement, so it is all-or-nothing at the database: either every row
    // in the batch lands, or (on any constraint violation) none does. Two
    // sequential `.insert()` calls would NOT have this property — the first
    // could commit while the second fails, which is exactly the half-landed
    // confirm-with-no-amount pair this method exists to make impossible.
    const { error } = await this.client
      .from("live_question_answers")
      .insert(inputs.map(toRow));

    if (error) {
      console.error(
        "[live-questions] answers batch insert failed",
        error.message,
      );
      return false;
    }
    return true;
  }

  async listMethodLocks(owner: ArtefactOwner): Promise<readonly MethodLock[]> {
    // Rows arrive OLDEST FIRST, and the first sighting of each vehicle wins —
    // that vehicle's original choice. A later row is history, not a permitted
    // override (see method-lock.ts). `.limit(1)` is gone deliberately: under the
    // per-person key one row was the whole answer, but a person may now hold one
    // lock per vehicle, and taking the first row alone would hand a two-van
    // subbie whichever method he happened to choose first for BOTH vans.
    //
    // Scoped to ONE owner column — never the union of both. See the interface.
    const scope = ownerColumn(owner);
    const { data, error } = await this.client
      .from("expense_method_locks")
      .select("vehicle_id, method, first_tax_year, chosen_at")
      .eq(scope.column, scope.value)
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

  async saveMethodLock(
    owner: ArtefactOwner,
    lock: MethodLock,
  ): Promise<boolean> {
    const { error } = await this.client.from("expense_method_locks").insert({
      // Both columns, exactly one non-null — satisfies the
      // expense_method_locks_one_owner CHECK by construction.
      ...ownerColumns(owner),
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

  async listVehicles(owner: ArtefactOwner): Promise<readonly Vehicle[]> {
    const scope = ownerColumn(owner);
    const { data, error } = await this.client
      .from("vehicles")
      .select("id, label, kind")
      .eq(scope.column, scope.value)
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
    owner: ArtefactOwner,
    label: string,
    kind: VehicleKind,
  ): Promise<Vehicle | null> {
    // `select().single()` so the DEFAULT-generated id comes back — it is the key
    // the method lock is written against, and inventing one here would defeat
    // the point of minting it server-side.
    const { data, error } = await this.client
      .from("vehicles")
      .insert({ ...ownerColumns(owner), label, kind })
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

  async promoteLeadArtefacts(
    leadId: string,
    profileId: string,
  ): Promise<boolean> {
    // ORDER MATTERS: vehicles first. The lock copies below point at vehicle
    // rows, and a lock that reached the profile while its vehicle was still
    // lead-scoped would be a profile-scoped choice about a vehicle the profile
    // does not own — invisible to `listVehicles`, so the roster would not show
    // it and the method question would be asked again.
    const { error: vehicleError } = await this.client
      .from("vehicles")
      // The CHECK constraint demands exactly one owner, so the lead_id must be
      // cleared in the SAME statement that sets profile_id.
      .update({ profile_id: profileId, lead_id: null })
      .eq("lead_id", leadId);

    if (vehicleError) {
      console.error(
        "[live-questions] vehicle promotion failed",
        vehicleError.message,
      );
      return false;
    }

    // ⚠️ COPIED, NOT MOVED. `tg_expense_method_locks_append_only` blocks UPDATE
    // outright, so an `.update()` here would raise at the database rather than
    // silently do the wrong thing — but it would still be a 500 on a page load.
    // The insert carries the ORIGINAL `chosen_at`, which is what keeps
    // `listMethodLocks`' earliest-per-vehicle reduction returning the choice
    // actually made first; the lead-scoped row stays behind as history.
    const [leadLocks, profileLocks] = await Promise.all([
      this.listMethodLocks({ kind: "lead", leadId }),
      this.listMethodLocks({ kind: "profile", profileId }),
    ]);

    // ⛔ THE PROFILE'S OWN LOCK ALWAYS WINS. A lock is permanent evidence of a
    // regulated choice, and the verified one is the older, better-attested
    // claim. Skipping rather than overwriting is also what makes this
    // idempotent: a second run sees the copy the first run made and does
    // nothing.
    const held = new Set(profileLocks.map((lock) => lock.vehicleId));
    const toCopy = leadLocks.filter((lock) => !held.has(lock.vehicleId));
    if (toCopy.length === 0) return true;

    const { error: lockError } = await this.client
      .from("expense_method_locks")
      .insert(
        toCopy.map((lock) => ({
          profile_id: profileId,
          lead_id: null,
          vehicle_id: lock.vehicleId,
          method: lock.method,
          first_tax_year: lock.firstTaxYear,
          chosen_at: lock.chosenAt,
        })),
      );

    if (lockError) {
      console.error(
        "[live-questions] method lock promotion failed",
        lockError.message,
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
