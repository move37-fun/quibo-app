import { resolve } from "node:path";
import { expect, it } from "vitest";
import { loadCorpusScenario } from "./load";
import { createLocalAdapters, runLocalScenario } from "./local-executors";

const root = resolve("test/fixtures/ai-intake-corpus");
const adapters = createLocalAdapters(root);

it.each([
  "zero-byte-pdf",
  "wrong-type-docx",
  "renamed-docx-as-pdf",
  "count-25-cis",
  "total-over-90mb",
])("rejects %s before model transport", async (name) => {
  const scenario = loadCorpusScenario(root, `06-hard-failures/${name}`);
  const result = await runLocalScenario(scenario, adapters);
  expect(result.status).toBe("passed");
  expect(result.modelCalls).toBe(0);
  expect(result.actual).toMatchObject({
    upload: { accepted: false },
    modelCalls: 0,
  });
});

it("accepts thirteen bank statements at the upload boundary", async () => {
  const scenario = loadCorpusScenario(root, "06-hard-failures/count-13-bank");
  const result = await runLocalScenario(scenario, adapters);
  expect(result.status).toBe("passed");
  expect(result.actual).toMatchObject({
    upload: { accepted: true, documentCount: 13 },
    modelCalls: 0,
  });
});

it.each([
  "truncated-json-txt",
  "duplicate-merchant-json",
  "fabricated-merchant-json",
])("refuses %s with no proposal persisted", async (name) => {
  const scenario = loadCorpusScenario(root, `06-hard-failures/${name}`);
  const result = await runLocalScenario(scenario, adapters);
  expect(result.status).toBe("passed");
  expect(result.actual).toMatchObject({
    transport: { code: "invalid_response" },
    proposalCount: 0,
  });
});

it("rejects JPEG upload yet accepts its labeled legacy transport block", async () => {
  const scenario = loadCorpusScenario(root, "02-parser-formats/03-phone-photo");
  const result = await runLocalScenario(scenario, adapters);
  expect(result.actual).toMatchObject({
    upload: { accepted: false },
    legacy: { transportAccepted: true },
  });
  expect(result.status).toBe("passed");
  expect(result.actual).toMatchObject({
    legacy: { transportAccepted: true, ocrEvaluated: false },
  });
  expect(result.modelCalls).toBe(0);
});

it("rejects a fourteenth bank statement even when each PDF is valid", async () => {
  const scenario = loadCorpusScenario(root, "06-hard-failures/count-13-bank");
  const files = await Promise.all(
    scenario.inputs.map((input) => adapters.readUpload(input)),
  );
  expect(adapters.validateUpload([...files, files[0]])).toMatch(
    /no more than 13/,
  );
});
