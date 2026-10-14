import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { updateDerived } from "./update-derived.mjs";

const root = join(process.cwd(), "test/fixtures/ai-intake-corpus");
const id = "09-van-finance/01-bank-card-payments";

it("emits no candidate when signed-off calculation still matches reviewed financial assertions", async () => {
  const output = await mkdtemp(join(tmpdir(), "corpus-derived-"));
  const result = await updateDerived(root, output);
  expect(result.changedFiles).toEqual([]);
  expect(JSON.parse(await readFile(result.diffPath, "utf8"))).toEqual([]);
});

it("writes only a candidate financial assertion when calculation changes", async () => {
  const output = await mkdtemp(join(tmpdir(), "corpus-derived-"));
  const original = JSON.parse(
    await readFile(join(root, id, "assertions.json"), "utf8"),
  );
  const result = await updateDerived(root, output, {
    calculate: (_scenario, actual) => ({
      ...actual,
      customer: {
        ...actual.customer,
        recompute: { ...actual.customer.recompute, box20: 401 },
      },
    }),
  });
  expect(result.changedFiles).toEqual([
    `${id}/assertions.json`,
    "00-manifest/hashes.json",
  ]);
  const candidate = JSON.parse(
    await readFile(join(output, id, "assertions.json"), "utf8"),
  );
  expect(
    candidate.assertions.find(
      (item: { path: string }) => item.path === "/customer/recompute/box20",
    ).expected,
  ).toBe(401);
  expect(candidate.answers).toEqual(original.answers);
  expect(
    candidate.assertions.filter(
      (item: { path: string }) => item.path !== "/customer/recompute/box20",
    ),
  ).toEqual(
    original.assertions.filter(
      (item: { path: string }) => item.path !== "/customer/recompute/box20",
    ),
  );
  expect(JSON.parse(await readFile(result.diffPath, "utf8"))).toMatchObject([
    { path: "/customer/recompute/box20", before: 400, after: 401 },
  ]);
  const candidateBytes = await readFile(join(output, id, "assertions.json"));
  const inventory = JSON.parse(
    await readFile(join(output, "00-manifest/hashes.json"), "utf8"),
  );
  expect(inventory.files[`${id}/assertions.json`]).toMatchObject({
    sha256: createHash("sha256").update(candidateBytes).digest("hex"),
    sizeBytes: candidateBytes.length,
  });
  expect(
    JSON.parse(await readFile(join(root, id, "assertions.json"), "utf8")),
  ).toEqual(original);
});
