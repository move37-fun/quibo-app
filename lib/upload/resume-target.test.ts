import { beforeEach, describe, expect, it, vi } from "vitest";

const findActiveTokenForLead = vi.fn();
const maybeSingle = vi.fn();

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findActiveTokenForLead }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}));

import { resolveResumeTarget } from "./resume-target";

const LEAD = "11111111-1111-4111-8111-111111111111";

describe("resolveResumeTarget", () => {
  beforeEach(() => {
    findActiveTokenForLead.mockReset();
    maybeSingle.mockReset();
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
