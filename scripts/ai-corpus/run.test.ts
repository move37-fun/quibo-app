import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import { runCorpus } from "./run.mjs";

async function fixture(types: ("bank" | "credit_card" | "cis")[]) {
  const dir = await mkdtemp(join(tmpdir(), "quibo-corpus-run-"));
  const root = join(dir, "corpus");
  const id = "sample/interaction";
  const files = types.map((type, index) => {
    const path = `inputs/${type}-${index}.pdf`;
    const bytes = Buffer.from(`%PDF-1.7\nSPECIMEN ${type} ${index}\n%%EOF`);
    return {
      path,
      bytes,
      type,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
  for (const file of files) {
    const path = join(root, id, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.bytes);
  }
  await mkdir(join(root, "00-manifest"), { recursive: true });
  await writeFile(
    join(root, "00-manifest/scenarios.json"),
    JSON.stringify({
      corpus_version: "2.1.0",
      tax_year: "2025/26",
      scenarios: [{ id, path: id, result_type: "expected" }],
    }),
  );
  await writeFile(
    join(root, "00-manifest/hashes.json"),
    JSON.stringify({
      files: Object.fromEntries(
        files.map((file) => [
          `${id}/${file.path}`,
          { sha256: file.sha256, sizeBytes: file.bytes.length },
        ]),
      ),
    }),
  );
  await writeFile(
    join(root, id, "expected.json"),
    JSON.stringify({
      scenario_id: id,
      input_files: files.map((file) => file.path),
    }),
  );
  await writeFile(
    join(root, id, "assertions.json"),
    JSON.stringify({
      executor: "live",
      documentTypes: Object.fromEntries(
        files.map((file) => [file.path, file.type]),
      ),
      assertions: [
        {
          path: "/runStatus",
          operator: "eq",
          expected: "completed",
          sourcePath: "expected.json#/status",
        },
      ],
    }),
  );
  return { dir, root, id, files };
}

function api(
  options: {
    failedDocument?: number;
    throwFirstAdvance?: boolean;
    rawResponse?: string;
    reverseReceipts?: boolean;
  } = {},
) {
  let caseCount = 0;
  let docCount = 0;
  let advanced = false;
  const manifests = new Map<
    string,
    { sha256: string; documentType: string }[]
  >();
  const calls = {
    create: vi.fn(),
    upload: vi.fn(),
    start: vi.fn(),
    advance: vi.fn(),
    results: vi.fn(),
    link: vi.fn(),
    saveReport: vi.fn(),
  };
  return {
    calls,
    async createCase(name: string) {
      calls.create(name);
      return { id: `case-${++caseCount}` };
    },
    async upload(
      caseId: string,
      files: { file: File; documentType: string }[],
    ) {
      calls.upload(caseId, files);
      const docs = await Promise.all(
        files.map(async (item) => ({
          documentType: item.documentType,
          sha256: createHash("sha256")
            .update(Buffer.from(await item.file.arrayBuffer()))
            .digest("hex"),
        })),
      );
      manifests.set(caseId, docs);
      const documents = docs.map((doc) => ({
        id: `doc-${++docCount}`,
        sha256: doc.sha256,
      }));
      return {
        batches: [
          {
            batchId: `batch-${caseId}`,
            documentIds: (options.reverseReceipts
              ? [...documents].reverse()
              : documents
            ).map((doc) => doc.id),
            documents: options.reverseReceipts
              ? documents.reverse()
              : documents,
          },
        ],
      };
    },
    async link(input: unknown) {
      calls.link(input);
      return {
        caseId: (input as { caseId: string }).caseId,
        documentId: (input as { documentId?: string }).documentId ?? null,
      };
    },
    async start(caseId: string, ids: string[]) {
      calls.start(caseId, ids);
      return { id: "run-a" };
    },
    async advance(runId: string) {
      calls.advance(runId);
      if (options.throwFirstAdvance && calls.advance.mock.calls.length === 1) {
        advanced = true;
        throw new Error("interrupted");
      }
      advanced = true;
      return { runId, status: "completed", step: { kind: "complete" } };
    },
    async results(runId: string) {
      calls.results(runId);
      const docs = [...manifests.values()].at(-1) ?? [];
      return {
        run: {
          id: runId,
          status: advanced ? "completed" : "queued",
          stepResults: [],
          requestSnapshots: advanced ? [{}] : [],
        },
        files: docs.map((doc, index) => ({
          document: { sha256: doc.sha256, documentType: doc.documentType },
          outcome: index === options.failedDocument ? "failed" : "reconciled",
          code: index === options.failedDocument ? "invalid_response" : null,
          parsed: { transactions: [] },
          promptSha256: null,
          schemaSha256: null,
          attempts: 1,
        })),
        proposals: [],
        modelResponses: options.rawResponse
          ? [{ stage: "bank_parse", rawResponse: options.rawResponse }]
          : [],
      };
    },
    async saveReport(report: unknown) {
      calls.saveReport(report);
      return { id: "report-a" };
    },
  };
}

it("creates one case per PDF and runs the single-document case", async () => {
  const specimen = await fixture(["bank"]);
  const fake = api();
  const results = await runCorpus({
    ids: [specimen.id],
    maxModelCalls: 2,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  });
  expect(fake.calls.create).toHaveBeenCalledTimes(1);
  expect(fake.calls.upload).toHaveBeenCalledTimes(1);
  expect(fake.calls.start).toHaveBeenCalledTimes(1);
  expect(results[0]?.status).toBe("passed");
  expect(
    JSON.parse(
      await readFile(
        join(specimen.dir, "reports", specimen.id, "actual.json"),
        "utf8",
      ),
    ),
  ).toMatchObject({ runStatus: "completed" });
  expect(fake.calls.saveReport).toHaveBeenCalledWith(
    expect.objectContaining({
      artifacts: expect.arrayContaining([
        join(specimen.dir, "reports", specimen.id, "actual.json"),
      ]),
    }),
  );
});

it("recovers private raw response artifacts from a completed run on resume", async () => {
  const specimen = await fixture(["bank"]);
  const fake = api({ rawResponse: "raw model result" });
  const options = {
    ids: [specimen.id],
    maxModelCalls: 2,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  };
  await runCorpus(options);
  const rawPath = join(
    specimen.dir,
    "reports",
    specimen.id,
    "raw-response-1-bank_parse.txt",
  );
  expect(await readFile(rawPath, "utf8")).toBe("raw model result");
  const journal = JSON.parse(await readFile(options.resumePath, "utf8"));
  const progress = Object.values(journal.scenarios)[0] as {
    reportSaved: boolean;
    result: { artifacts: string[] };
  };
  expect(progress.reportSaved).toBe(true);
  expect(progress.result.artifacts).toContain(rawPath);
  await writeFile(rawPath, "stale");
  await runCorpus(options);
  expect(await readFile(rawPath, "utf8")).toBe("raw model result");
  expect(fake.calls.advance).toHaveBeenCalledTimes(1);
});

it("keeps reviewed expected values out of all parser and categorizer requests", async () => {
  const specimen = await fixture(["bank"]);
  const oracle = "SECRET_ORACLE_ONLY_FOR_COMPARISON";
  await writeFile(
    join(specimen.root, specimen.id, "assertions.json"),
    JSON.stringify({
      executor: "live",
      documentTypes: { [specimen.files[0].path]: "bank" },
      assertions: [
        {
          path: "/runStatus",
          operator: "eq",
          expected: oracle,
          sourcePath: "expected.json#/status",
        },
      ],
    }),
  );
  const fake = api();
  await runCorpus({
    ids: [specimen.id],
    maxModelCalls: 2,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  });
  expect(
    JSON.stringify([
      fake.calls.create.mock.calls,
      fake.calls.upload.mock.calls.map(([caseId, files]) => [
        caseId,
        files.map((file: { file: File }) => file.file.name),
      ]),
      fake.calls.start.mock.calls,
      fake.calls.advance.mock.calls,
    ]),
  ).not.toContain(oracle);
});

it("adds one interaction case for bank/card/CIS and fails if one file fails", async () => {
  const specimen = await fixture(["bank", "credit_card", "cis"]);
  const fake = api({ failedDocument: 1 });
  const results = await runCorpus({
    ids: [specimen.id],
    maxModelCalls: 5,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  });
  expect(fake.calls.create).toHaveBeenCalledTimes(4);
  expect(fake.calls.start).toHaveBeenCalledTimes(1);
  expect(results[0]?.status).toBe("failed");
  expect(results[0]?.diffs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: "/documents/1/outcome" }),
    ]),
  );
});

it("maps grouped IDs to PDF hashes when database receipts are returned out of order", async () => {
  const specimen = await fixture(["bank", "credit_card", "cis"]);
  const fake = api({ reverseReceipts: true });
  await runCorpus({
    ids: [specimen.id],
    maxModelCalls: 5,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  });
  expect(fake.calls.start).toHaveBeenCalledWith("case-4", [
    "doc-4",
    "doc-5",
    "doc-6",
  ]);
});

it("resumes after an interrupted advance without reupload or an extra model request", async () => {
  const specimen = await fixture(["bank"]);
  const fake = api({ throwFirstAdvance: true });
  const options = {
    ids: [specimen.id],
    maxModelCalls: 2,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  };
  await expect(runCorpus(options)).rejects.toThrow("interrupted");
  expect(fake.calls.upload).toHaveBeenCalledTimes(1);
  const results = await runCorpus(options);
  expect(results[0]?.status).toBe("passed");
  expect(fake.calls.upload).toHaveBeenCalledTimes(1);
  expect(fake.calls.start).toHaveBeenCalledTimes(1);
  expect(fake.calls.advance).toHaveBeenCalledTimes(1);
});

it("blocks before any case creation when the explicit model budget is exhausted", async () => {
  const specimen = await fixture(["bank"]);
  const fake = api();
  const results = await runCorpus({
    ids: [specimen.id],
    maxModelCalls: 0,
    resumePath: join(specimen.dir, "journal.json"),
    artifactDir: join(specimen.dir, "reports"),
    api: fake,
    root: specimen.root,
  });
  expect(results[0]?.status).toBe("blocked");
  expect(fake.calls.create).not.toHaveBeenCalled();
});
