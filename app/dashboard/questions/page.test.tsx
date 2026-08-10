import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The two REFUSALS this page owes, and nothing else.
 *
 * The first page test in this repo, added because spec §12's
 * `EXPENSE_TAXONOMY_SIGNED_OFF` gate has no other home: it is a property of the
 * page boundary, not of any pure function. The page's default export is an
 * async server component, so it is called directly and the refusal is observed
 * as `notFound()` throwing — nothing is rendered, which is why the runner is
 * mocked away rather than pulled in.
 */
const flags = vi.hoisted(() => ({
  customerDashboardEnabled: true,
  taxonomySignedOff: true,
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboardEnabled;
  },
}));
vi.mock("@/config/expense-categories", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

// notFound()/redirect() throw in Next; these stand-ins keep that shape so the
// test can tell which one fired without a router.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

const getCurrentProfile = vi.fn(async () => ({
  id: "profile-1",
  email: "subbie@example.com",
  role: "user",
  display_name: null,
  avatar_url: null,
}));
vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: () => getCurrentProfile(),
}));

const findAdoptableCases = vi.fn(async (_email: string) => []);
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: vi.fn(async () => []),
    getMethodLock: vi.fn(async () => null),
  }),
}));

// Display only, and it pulls the whole UI tree in with it — irrelevant to a
// test about refusing before anything renders.
vi.mock("@/components/dashboard/QuestionRunner", () => ({
  LiveQuestionsFlow: () => null,
}));

import QuestionsPage from "./page";

beforeEach(() => {
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  getCurrentProfile.mockClear();
});

describe("/dashboard/questions", () => {
  it("404s while the customer dashboard is dark", async () => {
    flags.customerDashboardEnabled = false;
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getCurrentProfile).not.toHaveBeenCalled();
  });

  it("404s when the expense taxonomy is not signed off", async () => {
    // Spec §12: the flow refuses outright rather than asking questions phrased
    // in an unsigned taxonomy and minting Confirmed claims against it.
    flags.taxonomySignedOff = false;
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getCurrentProfile).not.toHaveBeenCalled();
  });

  it("gets past both gates when they are open", async () => {
    // The direction guard: a gate that refused unconditionally would pass both
    // tests above and take the whole flow down. With no case to select, the
    // page redirects to /dashboard — which proves it got as far as case
    // resolution.
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(getCurrentProfile).toHaveBeenCalled();
  });
});
