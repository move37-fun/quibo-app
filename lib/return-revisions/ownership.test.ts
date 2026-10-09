import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  templateYear: "2025/26",
  adoption: true,
  enabled: true,
  stepped: true,
  dashboard: true,
  tokenLead: "lead" as string | null,
  session: "ok",
  year: "2025/26",
  region: "rest_of_uk",
  cases: [{ leadId: "lead", taxYear: "2025/26", taxRegion: "rest_of_uk" }],
}));
vi.mock("@/config/hmrc-pdf-layout", () => ({
  get SA_PDF_TEMPLATE_VERSION() {
    return h.templateYear;
  },
}));
vi.mock("@/lib/live-questions/promote", () => ({
  promoteLeadArtefacts: async () => h.adoption,
}));
vi.mock("@/config/return-revisions", () => ({
  get RETURN_REVISIONS_ENABLED() {
    return h.enabled;
  },
}));
vi.mock("@/config/token-journey", () => ({
  get TOKEN_JOURNEY_STEPPED() {
    return h.stepped;
  },
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return h.dashboard;
  },
}));
vi.mock("@/config/paper-post", () => ({ PAPER_POST_FLOW_ENABLED: true }));
vi.mock("@/config/expense-categories", () => ({
  EXPENSE_TAXONOMY_SIGNED_OFF: true,
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () => ({
    status: h.session,
    profile: { id: "profile", email: "verified@example.test" },
  }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => h.cases,
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async () => h.tokenLead,
  }),
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    taxContextFor: async () => ({ taxYear: h.year, taxRegion: h.region }),
  }),
}));

import { resolveRevisionOwnership } from "./ownership";

beforeEach(() => {
  h.templateYear = "2025/26";
  h.adoption = true;
  h.enabled = true;
  h.stepped = true;
  h.dashboard = true;
  h.tokenLead = "lead";
  h.session = "ok";
  h.year = "2025/26";
  h.region = "rest_of_uk";
});
describe("revision ownership", () => {
  it("refuses session ownership when verified case adoption cannot be established", async () => {
    h.adoption = false;
    expect(
      await resolveRevisionOwnership({ kind: "session", leadId: "lead" }),
    ).toBeNull();
  });
  it("resolves a token to its lead without a supplied case ID", async () => {
    expect(
      await resolveRevisionOwnership({ kind: "token", token: "private" }),
    ).toMatchObject({
      leadId: "lead",
      profileId: null,
      subject: { kind: "lead", leadId: "lead" },
    });
  });
  it.each(["expired", "disabled", "unsupported-year", "unsupported-region"])(
    "refuses %s token context",
    async (reason) => {
      if (reason === "expired") h.tokenLead = null;
      if (reason === "disabled") h.stepped = false;
      if (reason === "unsupported-year") h.year = "2024/25";
      if (reason === "unsupported-region") h.region = "scotland";
      expect(
        await resolveRevisionOwnership({ kind: "token", token: "private" }),
      ).toBeNull();
    },
  );
  it("resolves only the verified session's case and preserves its profile context", async () => {
    expect(
      await resolveRevisionOwnership({ kind: "session", leadId: "lead" }),
    ).toMatchObject({
      profileId: "profile",
      subject: { kind: "profile", profileId: "profile", taxYear: "2025/26" },
    });
    expect(
      await resolveRevisionOwnership({ kind: "session", leadId: "foreign" }),
    ).toBeNull();
  });
  it.each(["signed-out", "mfa-required"])(
    "refuses a %s session before resolving a case",
    async (status) => {
      h.session = status;
      expect(
        await resolveRevisionOwnership({ kind: "session", leadId: "lead" }),
      ).toBeNull();
    },
  );
});

it("retains archive ownership after the creation year advances without enabling new revisions", async () => {
  h.templateYear = "2026/27";
  expect(
    await resolveRevisionOwnership({ kind: "token", token: "private" }),
  ).toBeNull();
  expect(
    await resolveRevisionOwnership(
      { kind: "token", token: "private" },
      "archive",
    ),
  ).toMatchObject({
    leadId: "lead",
    taxYear: "2025/26",
    canCreateRevision: false,
  });
});
