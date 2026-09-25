import { describe, expect, it } from "vitest";
import { tokenStateFromRow } from "@/lib/cis-documents/store";

describe("launch token state", () => {
  const now = new Date("2026-09-25T12:00:00Z");
  it("keeps an active token private for the launch send", () => {
    expect(
      tokenStateFromRow(
        {
          upload_token: "opaque",
          token_expires_at: "2026-10-01T00:00:00Z",
          revoked_at: null,
        },
        now,
      ),
    ).toEqual({ kind: "active", value: "opaque" });
  });
  it("distinguishes expiry from explicit revocation", () => {
    expect(
      tokenStateFromRow(
        {
          upload_token: "opaque",
          token_expires_at: "2026-09-01T00:00:00Z",
          revoked_at: null,
        },
        now,
      ),
    ).toEqual({ kind: "expired" });
    expect(
      tokenStateFromRow(
        {
          upload_token: "opaque",
          token_expires_at: "2026-10-01T00:00:00Z",
          revoked_at: "2026-09-24T00:00:00Z",
        },
        now,
      ),
    ).toEqual({ kind: "revoked" });
  });
  it("keeps a missing row distinct from a database error", () => {
    expect(tokenStateFromRow(null, now)).toEqual({ kind: "missing" });
    expect(tokenStateFromRow(null, now, true)).toEqual({ kind: "error" });
  });
});
