import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/case-status/store", () => ({ loadCaseArtefacts: vi.fn() }));
// resumeToken is read by closure, not by value, so it must be declared before
// this factory ever runs (see the `let resumeToken` below) — the same pattern
// the file already uses for mockLoad's per-test return values.
vi.mock("@/lib/upload/resume-target", () => ({
  resolveResumeTarget: async () => resumeToken,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "sid-1" }) }),
}));

import { loadCaseArtefacts } from "@/lib/case-status/store";
import { POST } from "./route";

const mockLoad = vi.mocked(loadCaseArtefacts);

const LEAD = "11111111-1111-1111-1111-111111111111";

// Whether resolveResumeTarget resolves a live token for the current test;
// null (no token) unless a test opts in.
let resumeToken: string | null = null;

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
  resumeToken = null;
});

describe("POST /api/case/progress", () => {
  it("returns presence for each station's artefact", async () => {
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      parsedStatementCount: 4,
      answerCount: 0,
      declarationCount: 0,
    });

    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      presence: {
        cisDocumentsReceived: true,
        hasStatementBatch: true,
        hasParsedStatement: true,
        hasAnswer: false,
        hasDeclaration: false,
      },
      hasToken: false,
    });
  });

  it("returns presence null when the counts cannot be established", async () => {
    // NOT all-false. A zeroed set would tell a subbie who uploaded last week
    // that we are still waiting for their documents.
    mockLoad.mockResolvedValue(null);

    const res = await post({ leadId: LEAD });

    expect(res.status).toBe(200);
    // hasToken is independent of artefact presence, so it is still reported
    // even when the counts themselves are unavailable.
    await expect(res.json()).resolves.toEqual({
      ok: true,
      presence: null,
      hasToken: false,
    });
  });

  it("reports that a live token exists without disclosing it", async () => {
    resumeToken = "tok-secret";
    const response = await POST(
      new Request("https://quibo.co.uk/api/case/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId: LEAD }),
      }),
    );
    const body = await response.json();
    expect(body.hasToken).toBe(true);
    // BOOLEAN ONLY. The token is a credential and the browser may only ever
    // receive it as the Location header of /upload/resume.
    expect(JSON.stringify(body)).not.toContain("tok-secret");
  });

  it("reports no token when none resolves", async () => {
    resumeToken = null;
    const response = await POST(
      new Request("https://quibo.co.uk/api/case/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId: LEAD }),
      }),
    );
    expect((await response.json()).hasToken).toBe(false);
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
      presence: {
        cisDocumentsReceived: false,
        hasStatementBatch: false,
        hasParsedStatement: false,
        hasAnswer: false,
        hasDeclaration: false,
      },
      hasToken: false,
    });
  });

  it("never returns a count, a file or anything but presence", async () => {
    mockLoad.mockResolvedValue({
      cisDocumentsReceived: true,
      statementBatchCount: 3,
      parsedStatementCount: 12,
      answerCount: 0,
      declarationCount: 0,
    });

    const body = (await (await post({ leadId: LEAD })).json()) as {
      presence: object;
      hasToken: unknown;
    };

    expect(Object.keys(body).sort()).toEqual(["hasToken", "ok", "presence"]);
    // The presence object itself must carry only booleans, never a number.
    expect(
      Object.values(body.presence).every((v) => typeof v === "boolean"),
    ).toBe(true);
    // hasToken is a legitimate boolean addition, not a leaked count or file.
    expect(typeof body.hasToken).toBe("boolean");
  });
});
