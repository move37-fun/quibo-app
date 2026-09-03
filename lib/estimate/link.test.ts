import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));

vi.mock("@/lib/env", () => ({ readEnv: (key: string) => h.env[key] }));

import { estimateLinkFor } from "@/lib/estimate/link";

describe("estimateLinkFor", () => {
  beforeEach(() => {
    h.env = { BASE_URL: "https://quibo.co.uk" };
  });

  it("points at the estimate page on the token it was given", () => {
    expect(estimateLinkFor("tok-123")).toBe(
      "https://quibo.co.uk/estimate/tok-123",
    );
  });

  it("tolerates a trailing slash on BASE_URL", () => {
    h.env = { BASE_URL: "https://quibo.co.uk/" };
    expect(estimateLinkFor("tok-123")).toBe(
      "https://quibo.co.uk/estimate/tok-123",
    );
  });

  it("refuses to build a link when BASE_URL is unset", () => {
    // NO LOCALHOST FALLBACK: this link goes over WhatsApp to a real phone, and a
    // localhost URL delivered to a subbie is worse than the message not going.
    h.env = {};
    expect(estimateLinkFor("tok-123")).toBeNull();
  });

  it("refuses an empty token rather than linking to the collection path", () => {
    // `/estimate/` with no token would 404 at best; at worst it reads as a real page.
    expect(estimateLinkFor("")).toBeNull();
    expect(estimateLinkFor("   ")).toBeNull();
  });
});
