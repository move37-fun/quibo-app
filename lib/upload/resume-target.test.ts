import { beforeEach, describe, expect, it, vi } from "vitest";

const findActiveTokenForLead = vi.fn();
const maybeSingle = vi.fn();
// Spy on every link in the chain, not just the terminal call: the filter
// column ("id", not "session_id") IS the security gate, so a mock that
// discards its arguments would pass even if the implementation queried the
// wrong column. See the happy-path test below for the assertion that catches it.
const eq = vi.fn(() => ({ maybeSingle }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findActiveTokenForLead }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ from }),
}));

import { resolveResumeTarget } from "./resume-target";

const LEAD = "11111111-1111-4111-8111-111111111111";

describe("resolveResumeTarget", () => {
  beforeEach(() => {
    findActiveTokenForLead.mockReset();
    maybeSingle.mockReset();
    eq.mockClear();
    select.mockClear();
    from.mockClear();
  });

  it("returns the token when the lead id and session id both match", async () => {
    maybeSingle.mockResolvedValue({
      data: { session_id: "sid-1" },
      error: null,
    });
    findActiveTokenForLead.mockResolvedValue("tok_abc");
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" }),
    ).toBe("tok_abc");
    // The filter column is the security gate: assert the query is against
    // leads.id, never leads.session_id, or a wrong-column mutation would
    // pass unnoticed.
    expect(from).toHaveBeenCalledWith("leads");
    expect(select).toHaveBeenCalledWith("session_id");
    expect(eq).toHaveBeenCalledWith("id", LEAD);
  });

  it("returns null when the session id does not match the lead", async () => {
    maybeSingle.mockResolvedValue({
      data: { session_id: "sid-1" },
      error: null,
    });
    findActiveTokenForLead.mockResolvedValue("tok_abc");
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-other" }),
    ).toBeNull();
    expect(findActiveTokenForLead).not.toHaveBeenCalled();
  });

  it("returns null when the browser holds no session cookie", async () => {
    maybeSingle.mockResolvedValue({
      data: { session_id: "sid-1" },
      error: null,
    });
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: null }),
    ).toBeNull();
  });

  it("returns null when the lead has no session id stamped", async () => {
    // Imported cohort leads never ran the calculator, so they have no session.
    maybeSingle.mockResolvedValue({ data: { session_id: null }, error: null });
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" }),
    ).toBeNull();
  });

  it("returns null for an unknown lead", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" }),
    ).toBeNull();
  });

  it("returns null for a lead id that is not a uuid, without querying", async () => {
    expect(
      await resolveResumeTarget({ leadId: "nope", sessionId: "sid-1" }),
    ).toBeNull();
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it("returns null when the lead read fails", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" }),
    ).toBeNull();
  });

  it("returns null when the lead matches but no live token exists", async () => {
    maybeSingle.mockResolvedValue({
      data: { session_id: "sid-1" },
      error: null,
    });
    findActiveTokenForLead.mockResolvedValue(null);
    expect(
      await resolveResumeTarget({ leadId: LEAD, sessionId: "sid-1" }),
    ).toBeNull();
  });
});
