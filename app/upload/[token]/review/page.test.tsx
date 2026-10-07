// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ stepped: true, status: "valid" }));
const resolveToken = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("@/config/token-journey", () => ({
  get TOKEN_JOURNEY_STEPPED() {
    return state.stepped;
  },
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ resolveToken }),
}));

import ReviewStepPage from "./page";

const page = (token = "tok") =>
  ReviewStepPage({ params: Promise.resolve({ token }) });
beforeEach(() => {
  state.stepped = true;
  state.status = "valid";
  resolveToken
    .mockReset()
    .mockImplementation(async () => ({ status: state.status }));
});
describe("legacy AI review links", () => {
  it.each(["valid", "used", "expired"])(
    "redirects %s links to Documents, which owns expiry handling",
    async (status) => {
      state.status = status;
      await expect(page()).rejects.toThrow(
        "NEXT_REDIRECT:/upload/tok/documents#ai-review",
      );
      expect(resolveToken).toHaveBeenCalledWith("tok");
    },
  );
  it("preserves token encoding", async () => {
    await expect(page("a/b")).rejects.toThrow(
      "NEXT_REDIRECT:/upload/a%2Fb/documents#ai-review",
    );
  });
  it("rejects unknown tokens", async () => {
    state.status = "not_found";
    await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
  });
  it("stays unavailable when the stepped journey is disabled", async () => {
    state.stepped = false;
    await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(resolveToken).not.toHaveBeenCalled();
  });
});
