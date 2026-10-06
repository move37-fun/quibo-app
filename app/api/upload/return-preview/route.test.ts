import { expect, it } from "vitest";
import { POST } from "./route";

it.each(["token", "session"])(
  "never serves a preview for %s ownership",
  async (kind) => {
    const response = await POST(
      new Request("http://localhost/api/upload/return-preview", {
        method: "POST",
        body: JSON.stringify({
          ownership: { kind, token: "tok_live", leadId: "lead" },
        }),
      }),
    );
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({ error: "preview_unavailable" });
    expect(response.headers.get("content-type")).toContain("application/json");
  },
);
