import { describe, expect, it } from "vitest";
import {
  assertAdoptOnly,
  CohortImportError,
  cohortIdentityOf,
  type ExportRow,
  IMPORTED_SOURCE,
  mapExport,
  mapExportRow,
  planImport,
  stripPhoneTag,
  toUtcIso,
  validateCreateBatchArgs,
} from "./cohort-import";

/** A row shaped like the real connector export (values taken from its actual format). */
function row(over: Partial<ExportRow> = {}): ExportRow {
  return {
    id: "l:1381169857194342",
    created_time: "2026-07-10T11:04:15+02:00",
    campaign_id: "c:52519109799940",
    campaign_name: "Quibo_UK_First20_Leads",
    form_id: "f:1729194535073016",
    form_name: "Quibo_UK_First20_Leads-updated",
    platform: "fb",
    email: "Subbie@Example.com",
    full_name: "A Subbie",
    phone_number: "p:+447700900123",
    "did_you_work_under_cis_last_tax_year?": "yes",
    "roughly_what_did_you_earn_under_cis?": "£20–35k",
    "have_you_already_filed_that_year's_return?": "no",
    ...over,
  };
}

describe("stripPhoneTag", () => {
  // The tag has to go: leads.mobile must stay bare E.164 or the WhatsApp phone
  // matching in lib/admin/phone.ts can never match the row.
  it("removes the connector's p: tag", () => {
    expect(stripPhoneTag("p:+447700900123")).toBe("+447700900123");
  });

  it("leaves an already-bare number alone", () => {
    expect(stripPhoneTag("+447700900123")).toBe("+447700900123");
  });
});

describe("toUtcIso", () => {
  // One export legitimately mixes offsets, so this is correctness, not cosmetics.
  it("normalises a positive offset to UTC", () => {
    expect(toUtcIso("2026-07-10T11:04:15+02:00")).toBe(
      "2026-07-10T09:04:15.000Z",
    );
  });

  it("normalises a negative offset to UTC", () => {
    expect(toUtcIso("2026-07-17T06:41:13-05:00")).toBe(
      "2026-07-17T11:41:13.000Z",
    );
  });

  it("rejects an unparseable timestamp", () => {
    expect(() => toUtcIso("not a date", 4)).toThrow(CohortImportError);
    expect(() => toUtcIso("not a date", 4)).toThrow(/row 4/);
  });
});

describe("mapExportRow", () => {
  it("maps the export's fields onto the established lead shape", () => {
    expect(mapExportRow(row())).toEqual({
      // Identifiers keep their type tag — the export is the evidence.
      consentEvidenceRef: "l:1381169857194342",
      consentAt: "2026-07-10T09:04:15.000Z",
      name: "A Subbie",
      email: "subbie@example.com",
      mobile: "+447700900123",
      // The campaign name, on its OWN field — never folded into `source`.
      campaign: "Quibo_UK_First20_Leads",
      product: "other",
      ref: "fb",
      cisStatus: "yes",
      incomeBand: "£20–35k",
      alreadyFiled: "no",
    });
  });

  // The regression this split exists to prevent. `leads.source` is documented as the
  // originating calculator slug, and imports used to write the campaign name into it —
  // so the column meant two different things depending on who wrote the row, and the
  // adopt guard in scripts/import-lead-cohort.ts keyed off that overload. A mapped lead
  // must carry the campaign on `campaign` and must not carry a `source` at all; the
  // channel value is the script's to supply (IMPORTED_SOURCE), not the mapper's.
  it("keeps the campaign name out of any source field", () => {
    const mapped = mapExportRow(row({ campaign_name: "Quibo_UK_Test2_Leads" }));
    expect(mapped.campaign).toBe("Quibo_UK_Test2_Leads");
    expect(mapped).not.toHaveProperty("source");
    expect(Object.values(mapped)).not.toContain(IMPORTED_SOURCE);
  });

  it("lower-cases the email so adoption matching is stable", () => {
    expect(mapExportRow(row({ email: "MIXED@Case.CO.UK" })).email).toBe(
      "mixed@case.co.uk",
    );
  });

  it("passes the question answers through verbatim", () => {
    // These strings are stored as-is (note the inconsistent underscore/en-dash forms
    // the form itself produces); re-spelling them would fork the vocabulary.
    const mapped = mapExportRow(
      row({ "roughly_what_did_you_earn_under_cis?": "under_£20k" }),
    );
    expect(mapped.incomeBand).toBe("under_£20k");
  });

  it("turns blank answers into null rather than empty strings", () => {
    const mapped = mapExportRow(
      row({
        "did_you_work_under_cis_last_tax_year?": "",
        "roughly_what_did_you_earn_under_cis?": "   ",
      }),
    );
    expect(mapped.cisStatus).toBeNull();
    expect(mapped.incomeBand).toBeNull();
  });

  it("rejects a row missing a required field", () => {
    expect(() => mapExportRow(row({ id: "" }), 7)).toThrow(/row 7.*"id"/);
    expect(() => mapExportRow(row({ email: "" }))).toThrow(CohortImportError);
  });
});

describe("cohortIdentityOf", () => {
  it("reads the shared cohort facts", () => {
    expect(cohortIdentityOf([row(), row({ platform: "ig" })])).toEqual({
      formId: "f:1729194535073016",
      formName: "Quibo_UK_First20_Leads-updated",
      campaignId: "c:52519109799940",
      campaignName: "Quibo_UK_First20_Leads",
    });
  });

  // A batch row describes ONE form and one consent wording. Splitting silently would
  // attach the wrong provenance to half the leads.
  it("rejects a file mixing two forms", () => {
    expect(() => cohortIdentityOf([row(), row({ form_id: "f:999" })])).toThrow(
      /mixed cohort/,
    );
  });

  it("rejects a file mixing two campaigns", () => {
    expect(() =>
      cohortIdentityOf([row(), row({ campaign_name: "Other_Campaign" })]),
    ).toThrow(/mixed cohort/);
  });

  it("rejects an empty export", () => {
    expect(() => cohortIdentityOf([])).toThrow(/no data rows/);
  });
});

describe("mapExport", () => {
  it("returns the identity and every mapped lead", () => {
    const result = mapExport([row(), row({ id: "l:2", platform: "ig" })]);
    expect(result.identity.formId).toBe("f:1729194535073016");
    expect(result.leads).toHaveLength(2);
    expect(result.leads[1].ref).toBe("ig");
  });

  // The partial unique index would reject this too, but failing here names the row.
  it("rejects a duplicate lead id within the file", () => {
    expect(() => mapExport([row(), row()])).toThrow(/duplicate lead id/);
  });
});

describe("planImport", () => {
  const lead = mapExportRow(row());

  it("skips a lead whose platform id is already stored", () => {
    const plans = planImport(
      [lead],
      new Set([lead.consentEvidenceRef]),
      new Map(),
    );
    expect(plans[0].action).toBe("skip");
  });

  // The historical First-20 rows: they exist, but predate provenance.
  it("adopts an existing row that has no evidence id", () => {
    const plans = planImport(
      [lead],
      new Set(),
      new Map([[lead.email, "lead-uuid-1"]]),
    );
    expect(plans[0]).toMatchObject({ action: "adopt", id: "lead-uuid-1" });
  });

  it("inserts a lead that matches nothing", () => {
    const plans = planImport([lead], new Set(), new Map());
    expect(plans[0].action).toBe("insert");
  });

  // Idempotence: once adopted, the evidence id is present, so a re-run skips.
  it("prefers skip over adopt when both could match", () => {
    const plans = planImport(
      [lead],
      new Set([lead.consentEvidenceRef]),
      new Map([[lead.email, "lead-uuid-1"]]),
    );
    expect(plans[0].action).toBe("skip");
  });

  it("plans each lead independently", () => {
    const other = mapExportRow(row({ id: "l:2", email: "second@example.com" }));
    const plans = planImport(
      [lead, other],
      new Set([lead.consentEvidenceRef]),
      new Map(),
    );
    expect(plans.map((p) => p.action)).toEqual(["skip", "insert"]);
  });
});

describe("assertAdoptOnly", () => {
  const lead = mapExportRow(row());

  it("allows a plan of only adopts", () => {
    const plans = planImport(
      [lead],
      new Set(),
      new Map([[lead.email, "lead-uuid-1"]]),
    );
    expect(() => assertAdoptOnly(plans)).not.toThrow();
  });

  it("allows a plan of only skips", () => {
    const plans = planImport(
      [lead],
      new Set([lead.consentEvidenceRef]),
      new Map(),
    );
    expect(() => assertAdoptOnly(plans)).not.toThrow();
  });

  // An insert would be a lead the existing batch doesn't account for, and the batch is
  // append-only — its row_count could never be corrected to include it.
  it("rejects a plan containing an insert, and says how many", () => {
    const other = mapExportRow(row({ id: "l:2", email: "second@example.com" }));
    const plans = planImport(
      [lead, other],
      new Set(),
      new Map([[lead.email, "lead-uuid-1"]]),
    );
    expect(() => assertAdoptOnly(plans)).toThrow(CohortImportError);
    expect(() => assertAdoptOnly(plans)).toThrow(/1 row\(s\).*are new/);
    // Names the offending lead so the operator can find it in the export.
    expect(() => assertAdoptOnly(plans)).toThrow(/l:2/);
  });

  it("truncates the sample for a large mismatch but keeps the true count", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      mapExportRow(row({ id: `l:${i}`, email: `n${i}@example.com` })),
    );
    const plans = planImport(many, new Set(), new Map());
    expect(() => assertAdoptOnly(plans)).toThrow(/8 row\(s\)/);
    expect(() => assertAdoptOnly(plans)).toThrow(/…/);
  });
});

describe("validateCreateBatchArgs", () => {
  // A fully valid set of `--create-batch` arguments, as scripts/import-lead-cohort.ts'
  // parseArgs would produce them from the command line.
  const valid = {
    csv: undefined,
    cohort: "fb-lead-form-sep-2026",
    platform: "meta_lead_ads",
    importedBy: "gabriel@move37.fun",
    consentStatementFile: "./fb-form-consent.txt",
    consentStatementSource: "meta_form_definition",
    whatsappNamedInConsent: "true",
  } as const;

  // This is the safety property the whole n8n integration rests on: minting a batch
  // with no recorded provenance would defeat the reason `--create-batch` exists (no
  // batch means no recorded wording means no leads flow). Proved here with no database
  // connection, because that refusal must hold regardless of what Supabase project is
  // configured.
  it("accepts a fully-provenanced set of arguments", () => {
    expect(validateCreateBatchArgs(valid)).toEqual({
      cohort: "fb-lead-form-sep-2026",
      platform: "meta_lead_ads",
      importedBy: "gabriel@move37.fun",
      consentStatementFile: "./fb-form-consent.txt",
      consentStatementSource: "meta_form_definition",
      whatsappNamedInConsent: true,
    });
  });

  // THE REFUSAL IS THE FEATURE: no declaration, no batch, no leads. It replaced two
  // generations of regex that tried to read this off the wording and failed in both
  // directions — a false positive there is an unlawful send, a false negative a silently
  // unmessaged campaign. A human reads the form and says so, once per campaign.
  it("REFUSES to mint a batch without --whatsapp-named-in-consent", () => {
    expect(() =>
      validateCreateBatchArgs({ ...valid, whatsappNamedInConsent: undefined }),
    ).toThrow(/--whatsapp-named-in-consent/);
  });

  it("REFUSES a bare --whatsapp-named-in-consent flag with no value", () => {
    // parseArgs gives `true` for a valueless flag. Reading that as "yes" would let a
    // typo grant a channel, so it counts as not provided.
    expect(() =>
      validateCreateBatchArgs({ ...valid, whatsappNamedInConsent: true }),
    ).toThrow(/--whatsapp-named-in-consent/);
  });

  it("REFUSES anything but exactly true or false — no truthiness", () => {
    for (const value of ["yes", "y", "1", "TRUE", "no", "0"]) {
      expect(() =>
        validateCreateBatchArgs({ ...valid, whatsappNamedInConsent: value }),
      ).toThrow(/must be exactly "true" or "false"/);
    }
  });

  it("records an explicit false as false, not as absent", () => {
    // Three-state discipline: the operator read the wording and it does not name
    // WhatsApp. That is a decision, and it must not look like "never asked".
    expect(
      validateCreateBatchArgs({ ...valid, whatsappNamedInConsent: "false" }),
    ).toMatchObject({ whatsappNamedInConsent: false });
  });

  it("rejects --csv, naming why", () => {
    expect(() =>
      validateCreateBatchArgs({ ...valid, csv: "some-export.csv" }),
    ).toThrow(/mints a provenance row only.*imports nobody/s);
  });

  it("rejects a lone --create-batch --cohort x, naming every missing argument", () => {
    expect(() =>
      validateCreateBatchArgs({
        csv: undefined,
        cohort: "x",
        platform: undefined,
        importedBy: undefined,
        consentStatementFile: undefined,
        consentStatementSource: undefined,
        whatsappNamedInConsent: undefined,
      }),
    ).toThrow(CohortImportError);
    expect(() =>
      validateCreateBatchArgs({
        csv: undefined,
        cohort: "x",
        platform: undefined,
        importedBy: undefined,
        consentStatementFile: undefined,
        consentStatementSource: undefined,
        whatsappNamedInConsent: undefined,
      }),
    ).toThrow(
      /--platform.*--imported-by.*--consent-statement-file.*--consent-statement-source.*--whatsapp-named-in-consent/s,
    );
  });

  // parseArgs sets a bare flag (no value, or followed by another --flag) to `true`
  // rather than omitting it — that must be treated as "not provided", not as a truthy
  // value that happens to satisfy the check.
  it("treats a bare flag with no value as missing", () => {
    expect(() => validateCreateBatchArgs({ ...valid, cohort: true })).toThrow(
      /--cohort/,
    );
  });

  it("treats a whitespace-only value as missing", () => {
    expect(() =>
      validateCreateBatchArgs({ ...valid, importedBy: "   " }),
    ).toThrow(/--imported-by/);
  });

  it("rejects a consent-statement-source outside the accepted vocabulary", () => {
    expect(() =>
      validateCreateBatchArgs({
        ...valid,
        consentStatementSource: "operator_guess",
      }),
    ).toThrow(/must be one of: meta_form_definition, operator_attestation/);
  });

  // 'not_captured' is a legitimate DB value (the historical First-20 batch uses it) but
  // is deliberately not offered to a batch minted now — there is no excuse for not
  // knowing what a form being wired up today actually said.
  it("rejects 'not_captured' even though the database allows it", () => {
    expect(() =>
      validateCreateBatchArgs({
        ...valid,
        consentStatementSource: "not_captured",
      }),
    ).toThrow(CohortImportError);
  });
});
