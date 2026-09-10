/**
 * Who owns a per-person live-question artefact — a vehicle, or a
 * mileage-vs-actuals method lock.
 *
 * ⛔ THE POINT OF THE DISCRIMINANT IS THAT THERE IS NO THIRD, IMPLICIT STATE.
 * These artefacts used to be keyed on `profile_id` alone, which a token surface
 * cannot supply: a token proves ownership of the LEAD, never the identity of the
 * PERSON. Resolving a profile from the lead's email would close that gap and is
 * REJECTED — `leads.email` is typed at capture and never verified, so a mistyped
 * address would write one subbie's vehicles and a PERMANENT method lock onto a
 * stranger's profile. See the migration
 * 20260911090000_lead_scoped_answer_artefacts.sql for the full reasoning.
 *
 * Every store method that touches those two tables takes this union and switches
 * exhaustively on it, so a future third owner kind is a compile error rather than
 * a silently unscoped query — the same discipline `bank_statement_uploads` uses
 * for its three ownership proofs.
 */

/** A verified customer, proved by a magic-link session. The durable owner. */
export interface ProfileOwner {
  kind: "profile";
  profileId: string;
}

/**
 * A case proved only by its upload token. Temporary: `promoteLeadArtefacts`
 * moves these onto the profile the first time a verified session adopts the
 * case (see lib/live-questions/promote.ts).
 */
export interface LeadOwner {
  kind: "lead";
  leadId: string;
}

export type ArtefactOwner = ProfileOwner | LeadOwner;

/**
 * The `{ column, value }` pair an owner filters or writes by.
 *
 * One place decides which column an owner maps to, so a read and a write can
 * never disagree about it — the failure that mapping would produce is a query
 * scoped to the wrong owner, which returns a stranger's vehicles rather than
 * erroring.
 */
export function ownerColumn(owner: ArtefactOwner): {
  column: "profile_id" | "lead_id";
  value: string;
} {
  switch (owner.kind) {
    case "profile":
      return { column: "profile_id", value: owner.profileId };
    case "lead":
      return { column: "lead_id", value: owner.leadId };
  }
}

/**
 * The row fragment that stamps ownership on an INSERT — both columns, exactly
 * one of them non-null, so the `*_one_owner` CHECK constraints are satisfied by
 * construction rather than by the caller remembering to null the other.
 */
export function ownerColumns(owner: ArtefactOwner): {
  profile_id: string | null;
  lead_id: string | null;
} {
  switch (owner.kind) {
    case "profile":
      return { profile_id: owner.profileId, lead_id: null };
    case "lead":
      return { profile_id: null, lead_id: owner.leadId };
  }
}

/** Same owner? Used by the in-memory store to scope its arrays. */
export function sameOwner(a: ArtefactOwner, b: ArtefactOwner): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === "profile"
    ? a.profileId === (b as ProfileOwner).profileId
    : a.leadId === (b as LeadOwner).leadId;
}
