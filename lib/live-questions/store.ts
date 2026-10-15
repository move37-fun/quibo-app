/**
 * Customer question persistence. The Supabase adapter projects the append-only
 * question_submissions JSON history onto this interface. Latest answers win;
 * a vehicle's first motor-method choice remains its cross-year lock. The only
 * separate vehicle table stores server-issued IDs and ownership.
 *
 * The in-memory implementation is a local/test stub with the same public
 * behavior. It holds no database data and is reset with its runtime.
 */

import type { SaveDispositionInput } from "@/lib/dispositions/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import { SupabaseLiveQuestionStore } from "./submission-store";

export { SupabaseLiveQuestionStore } from "./submission-store";

import type { MethodLock, Vehicle, VehicleKind } from "./method-lock";
import { type ArtefactOwner, sameOwner } from "./owner";
import type { Answer } from "./types";

/** Input to a question answer entry in the immutable JSON submission. */
export interface SaveAnswerInput {
  returnRevisionId?: string;
  leadId: string;
  /**
   * WHO asserted this. The attributable half of the evidence.
   *
   * ⚠️ NULL MEANS "the holder of the upload token minted for `leadId`", with no
   * verified session behind it — the honest reading of what a token actually
   * proves. The row is still fully scoped, because `leadId` above is NOT NULL.
   *
   * ⛔ NEVER BACKFILLED, not even when that customer later signs in and adopts
   * the case. `question_submissions` is append-only, and stamping a profile
   * onto a row asserted before that identity was proved would be manufacturing
   * attribution after the fact. See the migration
   * 20260911090000_lead_scoped_answer_artefacts.sql.
   */
  profileId: string | null;
  /** The tax year this answer applies to, e.g. "2025/26". */
  taxYear: string;
  answer: Answer;
  prompt?: string | null;
  questionVersion?: string | null;
  choices?: readonly { value: string; label: string }[] | null;
  /**
   * What the answer was ABOUT — a digest of the group's sorted transaction ids
   * (see lib/expense-form/scope.ts `scopeDigest(lineKeys(group.lines))`).
   * Null for a case-level answer (turnover) that has no group, and
   * for a caller that does not know. Null re-asks — see that module's
   * `scopeStillCovers`. These fields travel inside the answer entry.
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
   * the answer lacks a recorded scope (still re-asks — see
   * lib/expense-form/scope.ts `scopeStillCovers`); an ABSENT key means no
   * answer exists at all. Collapsing those two would silently keep the
   * widening defect alive for every pre-existing row.
   *
   * MUST agree with `listAnswers` about which row is "current" per
   * `(lead_id, question_id)` — same submission sequence ordering — or an answer could be applied while a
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
  saveAnswersWithDispositions?(
    inputs: readonly SaveAnswerInput[],
    dispositions: readonly SaveDispositionInput[],
  ): Promise<boolean>;
  /**
   * The original mileage-vs-actuals choice for each of this owner's vehicles.
   * One entry per vehicle that has ever been chosen for; empty if never asked.
   *
   * Lead ownership sees that case alone. Verified profile ownership includes
   * all cases bound to that profile, including token-authored earlier choices.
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
    leadId?: string,
    taxYear?: string,
    returnRevisionId?: string,
  ): Promise<Vehicle | null>;
  /**
   * Move the slim vehicle registry onto `profileId` and bind the lead to that
   * verified profile. Immutable submissions are never copied or relabeled.
   *
   * Idempotent — safe to run on every page load of an adopted case.
   * Returns false on a write failure or ownership conflict.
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
    // A single batch belongs to one revision, just like its SQL submission row.
    if (
      inputs.some(
        (input) => input.returnRevisionId !== inputs[0]?.returnRevisionId,
      )
    )
      return false;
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

    // The in-memory stub copies locks on promotion to preserve the same first
    // choice that the JSON history projects without rewriting old rows. The
    // copy keeps the ORIGINAL chosenAt so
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
