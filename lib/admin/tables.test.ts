import { describe, expect, it } from "vitest";
import { TABLE_VIEWS } from "./tables";

/**
 * Config invariants for the admin table views.
 *
 * These guard a failure mode with no runtime signal: attachProfileLabels reads its
 * columns off the fetched row, so if a view's `select` stops projecting the FK (or the
 * fallback), every label resolves to undefined and the column just renders "—" on every
 * row. Nothing throws, nothing logs, and the page still looks plausible — which is
 * exactly the kind of thing a test has to catch instead of a reviewer.
 */

/** Column keys a view actually projects, from its PostgREST select string. */
function selected(select: string): string[] {
  return select.split(",").map((c) => c.trim());
}

describe("TABLE_VIEWS profileLabels", () => {
  const withLabels = Object.entries(TABLE_VIEWS).filter(
    ([, view]) => view.profileLabels,
  );

  it("covers the views that resolve a profile", () => {
    // Not an arbitrary snapshot: if a third view starts resolving profiles, the cases
    // below should be seen to cover it rather than silently applying.
    expect(withLabels.map(([key]) => key).sort()).toEqual([
      "admin_audit_log",
      "leads",
    ]);
  });

  for (const [key, view] of withLabels) {
    // biome-ignore lint/style/noNonNullAssertion: filtered on profileLabels above.
    const spec = view.profileLabels!;

    describe(key, () => {
      it("projects the profile-id column", () => {
        expect(selected(view.select)).toContain(spec.column);
      });

      it("projects the fallback column when it declares one", () => {
        if (!spec.fallback) return;
        expect(selected(view.select)).toContain(spec.fallback);
      });

      it("does not project the synthetic label key", () => {
        // `as` is attached in memory after the fetch; asking PostgREST for it would
        // fail the query outright.
        expect(selected(view.select)).not.toContain(spec.as);
      });

      it("renders the synthetic label, not the raw id", () => {
        const keys = view.columns.map((c) => c.key);
        expect(keys).toContain(spec.as);
        expect(keys).not.toContain(spec.column);
      });
    });
  }
});

describe("TABLE_VIEWS", () => {
  it("keeps removed lead fields out of the Leads query and columns", () => {
    const leads = TABLE_VIEWS.leads;
    const columns = leads.columns.map((column) => column.key);
    for (const field of ["cis_status", "already_filed"]) {
      expect(selected(leads.select)).not.toContain(field);
      expect(columns).not.toContain(field);
    }
  });

  for (const [key, view] of Object.entries(TABLE_VIEWS)) {
    describe(key, () => {
      it("orders by a column it projects", () => {
        expect(selected(view.select)).toContain(view.orderBy);
      });

      it("projects id, so rows can be keyed and linked", () => {
        expect(selected(view.select)).toContain("id");
      });
    });
  }
});
