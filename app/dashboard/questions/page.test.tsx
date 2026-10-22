// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  enabled: true,
  taxonomy: true,
  signedIn: true,
}));
const cases = vi.hoisted(() => vi.fn());
const sharedPage = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return state.enabled;
  },
}));
vi.mock("@/config/expense-categories", () => ({
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return state.taxonomy;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerSession: async () => {
    if (!state.signedIn) throw new Error("NEXT_REDIRECT:/login");
    return { id: "profile-1", email: "verified@example.com" };
  },
}));
vi.mock("@/lib/live-questions/adopt", () => ({ findAdoptableCases: cases }));
vi.mock("@/components/case-journey/CaseQuestionsPage", () => ({
  CaseQuestionsPage: sharedPage,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import QuestionsPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  state.enabled = true;
  state.taxonomy = true;
  state.signedIn = true;
  cases.mockResolvedValue([
    { leadId: "mine", taxYear: "2025/26", taxRegion: "rest_of_uk" },
  ]);
});
describe("account Questions entry", () => {
  it("passes the verified account context and revision to the shared controller", async () => {
    await QuestionsPage({
      searchParams: Promise.resolve({ case: "mine", revision: "rev-2" }),
    });
    expect(cases).toHaveBeenCalledWith("verified@example.com");
    expect(sharedPage).toHaveBeenCalledWith({
      context: {
        leadId: "mine",
        ownership: { kind: "session", leadId: "mine" },
        artefactOwner: { kind: "profile", profileId: "profile-1" },
        figureSubject: {
          kind: "profile",
          leadId: "mine",
          profileId: "profile-1",
          taxYear: "2025/26",
          taxRegion: "rest_of_uk",
        },
      },
      revisionSelector: "rev-2",
    });
  });
  it.each([undefined, "foreign"])(
    "refuses an unverified case selector %s",
    async (selected) => {
      await expect(
        QuestionsPage({ searchParams: Promise.resolve({ case: selected }) }),
      ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
      expect(sharedPage).not.toHaveBeenCalled();
    },
  );
  it("requires sign-in before reading cases", async () => {
    state.signedIn = false;
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(cases).not.toHaveBeenCalled();
  });
  it.each(["enabled", "taxonomy"] as const)(
    "refuses while %s is closed",
    async (flag) => {
      state[flag] = false;
      await expect(
        QuestionsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(cases).not.toHaveBeenCalled();
    },
  );
});
