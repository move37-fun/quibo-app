// @vitest-environment jsdom

/**
 * `/upload/[token]/bank` IS NO LONGER A PAGE, so this file no longer tests one.
 *
 * It rendered the bank half of the Documents station from 14 Sep 2026, when that
 * station was two pages. The five-station rail (#586) collapsed them into one and
 * the consolidated `DocumentUploadCard` took all three file families, so on
 * 22 Sep 2026 this route became what the stepped journey had already made it: a
 * forwarder that keeps old texts, bookmarks and open tabs working.
 *
 * Everything it used to assert (the upload form's ownership proof, the rail, the
 * `ParseProgressList` hand-off) is asserted where those things now live —
 * `app/upload/[token]/page.test.tsx` and `app/upload/[token]/documents/page.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  stepped: false,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
// Distinguishable from notFound's throw so a test can assert WHICH one fired,
// and carries the target in the message so a wrong destination fails loudly
// rather than merely "some redirect happened".
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
);

vi.mock("next/navigation", () => ({ notFound, redirect: redirectMock }));

vi.mock("@/config/token-journey", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/token-journey")>();
  return {
    ...actual,
    get TOKEN_JOURNEY_STEPPED() {
      return state.stepped;
    },
  };
});

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
  }),
}));

// Mocked so the "records nothing" assertion below reads a real spy rather than
// the absence of an import.
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

import { recordStationVisit } from "@/lib/events/station-visit";
import BankUploadPage from "./page";

/** Runs the page and returns whatever it threw, since every path throws. */
async function run(token = "tok-1") {
  try {
    await BankUploadPage({ params: Promise.resolve({ token }) });
  } catch (error) {
    return (error as Error).message;
  }
  return "NO_THROW";
}

beforeEach(() => {
  state.stepped = false;
  state.status = "valid";
  notFound.mockClear();
  redirectMock.mockClear();
  vi.mocked(recordStationVisit).mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("/upload/[token]/bank", () => {
  /**
   * ⛔ THE TARGET DIFFERS BY FLAG BECAUSE THE PAGES DO, and getting it backwards
   * 404s a subbie who followed a link we texted them: /documents exists only while the
   * flag is on, and /upload/[token] is a redirector rather than a page while it
   * is on. A single hard-coded destination would be wrong in one of the two
   * worlds, always.
   */
  it("forwards to the index Documents page while the stepped journey is off", async () => {
    state.stepped = false;
    expect(await run()).toBe("NEXT_REDIRECT:/upload/tok-1");
  });

  it("forwards to /documents while the stepped journey is on", async () => {
    state.stepped = true;
    expect(await run()).toBe("NEXT_REDIRECT:/upload/tok-1/documents");
  });

  /**
   * ⛔ VALIDATION ABOVE THE REDIRECT. A redirect is itself an answer, so
   * bouncing an unknown token onward would confirm the route exists and hand a
   * guesser the shape of the journey. It must look like a page that does not
   * exist instead.
   */
  it("404s an unknown token rather than forwarding it", async () => {
    state.status = "not_found";
    expect(await run()).toBe("NEXT_NOT_FOUND");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  /**
   * Expired and used links DO forward. Both are real links whose holder is
   * trying to get back into their own claim, and the page they land on explains
   * the state — refusing here would replace an explanation with a 404.
   */
  it.each(["expired", "used"] as const)(
    "still forwards a %s link, which the target page explains",
    async (status) => {
      state.status = status;
      expect(await run()).toBe("NEXT_REDIRECT:/upload/tok-1");
      expect(notFound).not.toHaveBeenCalled();
    },
  );

  /**
   * ⛔ NO STATION VISIT FROM A REQUEST THAT RENDERS NOTHING. `redirect()` throws,
   * so recording here would count an arrival the subbie never saw and inflate
   * the Documents drop-off metric in the direction that looks like success. The
   * page this forwards to records the visit it actually serves.
   */
  it("records no station visit, because it renders nothing", async () => {
    await run();
    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  /** The token is a credential in a path segment, so it must be encoded. */
  it("encodes the token into the destination", async () => {
    expect(await run("a/b?c")).toBe("NEXT_REDIRECT:/upload/a%2Fb%3Fc");
  });
});
