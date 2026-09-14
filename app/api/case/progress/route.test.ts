import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/case-status/store", () => ({ loadCaseArtefacts: vi.fn() }));

import { loadCaseArtefacts } from "@/lib/case-status/store";
import { POST } from "./route";

const mockLoad = vi.mocked(loadCaseArtefacts);

const LEAD = "11111111-1111-1111-1111-111111111111";

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/case/progress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  mockLoad.mockReset();
});

describe("POST /api/case/progress", () => {
  it("returns the stage the artefacts put the case in", async () => {
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      parsedStatementCount: 4,
      answerCount: 0,
      declarationCount: 0,
    });

    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, stage: "checking" });
  });

  it("returns stage null when the counts cannot be established", async () => {
    // NOT "awaiting_documents". A zeroed set would tell a subbie who uploaded last
    // week that we are still waiting for their documents.
    mockLoad.mockResolvedValue(null);

    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, stage: null });
  });

  it("refuses a body that is not a lead uuid", async () => {
    for (const body of [
      {},
      { leadId: "" },
      { leadId: "not-a-uuid" },
      { leadId: 7 },
    ]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(mockLoad).not.toHaveBeenCalled();
    }
  });

  it("refuses a body that is not JSON", async () => {
    const res = await POST(
      new Request("https://quibo.co.uk/api/case/progress", {
        method: "POST",
        body: "{",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("answers an unknown lead exactly as it answers a brand-new one", async () => {
    // The non-enumeration property: zero artefacts is what an unknown id and a real
    // new lead both produce, so the response cannot be read as "this lead exists".
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: false,
      statementBatchCount: 0,
      parsedStatementCount: 0,
      answerCount: 0,
      declarationCount: 0,
    });

    const res = await post({ leadId: LEAD });

    await expect(res.json()).resolves.toEqual({
      ok: true,
      stage: "awaiting_documents",
    });
  });

  it("never returns a count, a file or anything but the stage", async () => {
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: true,
      statementBatchCount: 3,
      parsedStatementCount: 12,
      answerCount: 0,
      declarationCount: 0,
    });

    const body = (await (await post({ leadId: LEAD })).json()) as object;

    expect(Object.keys(body).sort()).toEqual(["ok", "stage"]);
  });
});
