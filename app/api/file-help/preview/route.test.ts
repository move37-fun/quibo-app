import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ readEnv: () => "true" }));

import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

it("retires the sample generated PDF without serving bytes", async () => {
  const response = await GET(
    new Request("http://localhost/api/file-help/preview?format=pdf"),
  );
  expect(response.status).toBe(410);
  expect(response.headers.get("content-type")).not.toContain("application/pdf");
});
