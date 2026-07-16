import { test, expect } from "@playwright/test";

// Smoke test (c): a bogus CIS upload token must resolve to the not-found state,
// not a crash. app/upload/[token]/page.tsx calls notFound() for an unknown token
// (getCisDocumentStore().resolveToken → "not_found"), so the response is a clean
// 404 — never a 500. Holds with the in-memory store (no Supabase).
test("bogus upload token returns 404, not a crash", async ({ page }) => {
  const response = await page.goto("/upload/not-a-real-token");

  const status = response?.status();
  expect(status).toBe(404);
  // Guard the specific failure this test exists to catch: a server error.
  expect(status).not.toBe(500);
});
