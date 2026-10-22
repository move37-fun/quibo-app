import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("./results", () => ({ loadRunResults: mocks.load }));

import { compareRuns } from "./compare";

const manifest = [{ documentId: "doc-1", batchId: "batch-1", sha256: "a" }];
function result(id: string, caseId: string, balance: number, reason: string) {
  return {
    run: { id, testLeadId: caseId, manifest },
    files: [
      {
        document: manifest[0],
        outcome: "reconciled",
        code: null,
        parsed: { openingBalancePence: 100, closingBalancePence: balance },
      },
    ],
    proposals: [
      {
        batchId: "batch-1",
        merchantKey: "screwfix",
        category: "tools_and_equipment",
        confidence: "high",
        reason,
        modelReason: reason,
        codeOverride: null,
      },
    ],
  };
}

it("aligns pinned documents and merchant reasons while marking changed and unchanged fields", async () => {
  mocks.load.mockImplementation(async (_client: unknown, id: string) =>
    id === "left"
      ? result(id, "case-1", 150, "Tool merchant.")
      : result(id, "case-1", 200, "Hardware merchant."),
  );
  const comparison = await compareRuns({} as never, "left", "right", {
    role: "admin",
  } as never);
  const balance = comparison.files[0].fields.find(
    (field) => field.path === "closingBalancePence",
  );
  const opening = comparison.files[0].fields.find(
    (field) => field.path === "openingBalancePence",
  );
  expect(balance).toMatchObject({ before: 150, after: 200, changed: true });
  expect(opening).toMatchObject({ before: 100, after: 100, changed: false });
  expect(
    comparison.proposals[0].fields.find(
      (field) => field.path === "modelReason",
    ),
  ).toMatchObject({ changed: true });
  expect(comparison).not.toHaveProperty("accuracy");
});

it("refuses cross-case and changed-document comparisons", async () => {
  mocks.load.mockImplementation(async (_client: unknown, id: string) =>
    id === "left"
      ? result(id, "case-1", 150, "Tools")
      : result(id, "case-2", 150, "Tools"),
  );
  await expect(
    compareRuns({} as never, "left", "right", { role: "admin" } as never),
  ).rejects.toMatchObject({ code: "conflict" });
  mocks.load.mockImplementation(async (_client: unknown, id: string) => {
    const value = result(id, "case-1", 150, "Tools");
    if (id === "right") value.run.manifest = [{ ...manifest[0], sha256: "b" }];
    return value;
  });
  await expect(
    compareRuns({} as never, "left", "right", { role: "admin" } as never),
  ).rejects.toMatchObject({ code: "conflict" });
});
