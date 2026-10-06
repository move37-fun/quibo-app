import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  enabled: true,
  profile: { email: "owned@example.com" } as { email: string } | null,
  cases: [{ leadId: "mine" }] as { leadId: string }[],
}));
const write = vi.hoisted(() =>
  vi.fn(async (_input: { leadId: string; files: unknown[] }) => ({ ok: true })),
);
const latestAuthorization = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({ latestForLead: latestAuthorization }),
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return state.enabled;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    state.profile
      ? { status: "ok", profile: state.profile }
      : { status: "signed-out" },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.cases,
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ recordStatementsForVerifiedCase: write }),
}));

import { POST } from "./route";

function request(leadId: string) {
  const body = new FormData();
  body.set("leadId", leadId);
  body.set("consent", "true");
  body.append(
    "files",
    new File(["%PDF-1.4"], "cis.pdf", { type: "application/pdf" }),
  );
  return new Request("http://localhost/api/dashboard/cis-documents/submit", {
    method: "POST",
    body,
  });
}

beforeEach(() => {
  state.enabled = true;
  state.profile = { email: "owned@example.com" };
  state.cases = [{ leadId: "mine" }];
  write.mockClear();
  latestAuthorization.mockReset().mockResolvedValue(null);
});

describe("signed-in CIS upload", () => {
  it("refuses a new CIS batch after authorisation", async () => {
    latestAuthorization.mockResolvedValue({ id: "authorised" });
    const response = await POST(request("mine"));
    expect(response.status).toBe(409);
    expect(write).not.toHaveBeenCalled();
  });
  it("saves a files-only batch for an owned case", async () => {
    const response = await POST(request("mine"));
    expect(response.status).toBe(201);
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0].leadId).toBe("mine");
    expect(write.mock.calls[0][0].files).toHaveLength(1);
  });

  it("never writes a batch for another case", async () => {
    const response = await POST(request("theirs"));
    expect(response.status).toBe(404);
    expect(write).not.toHaveBeenCalled();
  });

  it("requires a signed-in customer", async () => {
    state.profile = null;
    const response = await POST(request("mine"));
    expect(response.status).toBe(401);
    expect(write).not.toHaveBeenCalled();
  });
});
