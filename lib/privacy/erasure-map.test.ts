/**
 * The map is a POLICY STATEMENT, so these tests assert the properties that make
 * it trustworthy rather than re-listing its contents.
 *
 * The failure this file exists to catch: a new table holding lead data ships
 * with no entry here, so erasure silently misses it and reports success. That
 * is the exact shape of the bug the map was written to prevent, and it is
 * invisible without a checked-in inventory to compare against.
 */
import { describe, expect, it } from "vitest";
import {
  ERASURE_TARGETS,
  retainedTargets,
  targetsNeedingExplicitDeletion,
} from "./erasure-map";

/**
 * Every table and bucket that holds, or references, a lead — captured from the
 * live schema on 2026-08-13.
 *
 * DELIBERATELY HAND-MAINTAINED. Deriving it from the map would make the test
 * tautological; the whole point is that a human adding a table has to touch two
 * places, and the second one fails loudly if they don't.
 */
const KNOWN_LEAD_LINKED_STORES = [
  "ai_test_runs",
  "ai_prompt_versions",
  "document_pipeline_steps",
  "document_pipeline_queue",
  "document_parse_retries",
  "document_fingerprints",
  "statement_accounts",
  "ai_review_labels",
  "cis_documents",
  "documents",
  "document_batches",
  "return_revision_sources",
  "upload_links",
  "document_parse_attempts",
  "bank_statement_uploads",
  "return_declarations",
  "lead_notes",
  "bank_feed_connections",
  "whatsapp_messages",
  "events",
  "auth.users",
  "parsed_statements",
  "parsed_cis_statements",
  "customer_document_removals",
  "categorize_proposals",
  "question_submissions",
  "statement_file_decisions",
  "statement_review_completions",
  "return_authorizations",
  "tr2_refusals",
  "cis-statements",
  "bank-statements",
  "admin_audit_log",
  "payments",
  "leads",
  "whatsapp_consent_events",
  "cis_statement_pipeline_steps",
  "cis_review_confirmations",
  "prepared_return_artifacts",
  "prepared_return_rendering_profiles",
  "filing_drafts",
  "prepared-returns",
] as const;

describe("the erasure map", () => {
  it("covers every store known to hold lead data", () => {
    const mapped = new Set(ERASURE_TARGETS.map((t) => t.name));
    const missing = KNOWN_LEAD_LINKED_STORES.filter((n) => !mapped.has(n));
    expect(missing).toEqual([]);
  });

  it("lists nothing that is not a known store", () => {
    // The other direction: a stale entry for a table that no longer exists
    // would make a preview claim to cover something it cannot read.
    const known = new Set<string>(KNOWN_LEAD_LINKED_STORES);
    expect(ERASURE_TARGETS.filter((t) => !known.has(t.name))).toEqual([]);
  });

  it("gives every target a reason, not just a disposition", () => {
    // A disposition without a `why` is an unreviewable decision about someone's
    // personal data. Length is a crude proxy, but it catches the empty string
    // and the one-word placeholder.
    for (const target of ERASURE_TARGETS) {
      expect(target.why.length).toBeGreaterThan(20);
    }
  });

  // Pre-created accounts mean an auth user exists for every Facebook lead. If
  // the map does not name it, an erasure run reports success and leaves the
  // account behind — the exact class of failure this map was written to make
  // impossible.
  it("declares auth users as a store holding lead data, requiring explicit deletion", () => {
    const store = ERASURE_TARGETS.find((t) => t.name === "auth.users");
    expect(store).toBeDefined();
    expect(store?.disposition).toBe("explicit");
  });

  it("declares parsed_cis_statements, which no lead delete can reach", () => {
    const target = ERASURE_TARGETS.find(
      (t) => t.name === "parsed_cis_statements",
    );
    expect(target).toBeDefined();
    // `explicit`, not `cascade`: the table carries lead_id with NO foreign key (so history
    // cannot be nulled from under us), which is exactly why deleting the lead row leaves
    // every transcribed CIS figure behind.
    expect(target?.disposition).toBe("explicit");
    expect(target?.kind).toBe("table");
  });

  // THE THREE ENTRIES A NAIVE IMPLEMENTATION GETS WRONG, pinned by name. If any
  // flips to a deleting disposition, this fails — deleting them destroys
  // evidence rather than honouring a right.
  //
  // The list is EXHAUSTIVE on purpose, so adding a `retain` is a deliberate act that
  // has to be argued for here too. whatsapp_consent_events was the third, added with
  // STOP handling: it is the suppression record, and deleting it would forget that
  // someone withdrew consent, so the next import would message them again — the one
  // case where honouring erasure literally causes the breach.
  it("RETAINS the audit log, payments and the consent suppression record", () => {
    expect(
      retainedTargets()
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      "admin_audit_log",
      "ai_prompt_versions",
      "payments",
      "whatsapp_consent_events",
    ]);
  });

  // The four verified gaps: these survive `delete from leads` untouched, and
  // are the reason "just delete the row" reports success while leaving data.
  it.each([
    "parsed_statements",
    "whatsapp_messages",
    "cis-statements",
    "auth.users",
  ])("requires explicit action for %s, which no cascade removes", (name) => {
    const names = targetsNeedingExplicitDeletion().map((t) => t.name);
    expect(names).toContain(name);
  });

  it("never marks a Storage bucket as cascading", () => {
    // Objects are referenced by path. No row delete has ever removed a file,
    // and a `cascade` here would be a claim that it does.
    for (const target of ERASURE_TARGETS.filter((t) => t.kind === "storage")) {
      expect(target.disposition).toBe("explicit");
    }
  });

  it("deletes the leads row itself explicitly, and never by cascade", () => {
    const leads = ERASURE_TARGETS.find((t) => t.name === "leads");
    expect(leads?.disposition).toBe("explicit");
  });
});
