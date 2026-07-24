import { afterEach, describe, expect, it, vi } from "vitest";

// The route's behaviour hinges on the PAPER_POST_FLOW_ENABLED gate, so we mock the config
// module to drive both states. A getter over hoisted state means the route (which reads the
// live import binding at call time) sees whatever `state.flag` is for the current test — no
// module re-import needed. Everything else (the generator, the UTR/NI validators) is real, so
// this exercises the route's own gating + validation, not the already-tested generator.
const state = vi.hoisted(() => ({ flag: false }));
vi.mock("@/config/paper-post", () => ({
  get PAPER_POST_FLOW_ENABLED() {
    return state.flag;
  },
}));

import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import { POST } from "./route";

/** All four statements confirmed for the current version — the happy-path declaration. */
function validDeclaration() {
  return {
    confirmations: Object.fromEntries(
      DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
    ),
    declarationVersion: DECLARATION_VERSION,
  };
}

function post(body: unknown): Request {
  return new Request("http://localhost/api/prepared-return", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// A complete, valid payload — real (non-defaulted) figures + valid SA100 details.
function validBody() {
  return {
    personal: {
      fullName: "Jordan Reyes",
      utr: "1234567890",
      nino: "AB123456C",
      address: {
        line1: "12 Example Row",
        town: "Newcastle",
        postcode: "NE1 1AA",
      },
      taxYear: "2025/26",
    },
    figures: {
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
    },
    declaration: validDeclaration(),
  };
}

afterEach(() => {
  state.flag = false;
});

describe("POST /api/prepared-return — flag gate", () => {
  it("404s while PAPER_POST_FLOW_ENABLED is false (dark in production)", async () => {
    state.flag = false;
    const res = await POST(post(validBody()));
    expect(res.status).toBe(404);
  });
});

describe("POST /api/prepared-return — with the flow enabled", () => {
  it("returns print-ready HTML for a valid payload", async () => {
    state.flag = true;
    const res = await POST(post(validBody()));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; html?: string };
    expect(json.ok).toBe(true);
    expect(json.html).toContain("<!doctype html>");
    expect(json.html).toContain("Jordan Reyes");
    expect(json.html).toContain("Box 9");
  });

  it("rejects a bad UTR with 400", async () => {
    state.flag = true;
    const body = validBody();
    body.personal.utr = "12345"; // not 10 digits
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });

  it("rejects a negative figure with 400", async () => {
    state.flag = true;
    const body = validBody();
    body.figures.cisDeducted = -1;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });

  it("returns only an { ok, html } envelope — no extra echo of the details", async () => {
    state.flag = true;
    const res = await POST(post(validBody()));
    const json = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(["html", "ok"]);
  });

  it("rejects a missing declaration with 400", async () => {
    state.flag = true;
    const body = validBody() as Record<string, unknown>;
    delete body.declaration;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });

  it("rejects when any single statement is not confirmed (400, no return prepared)", async () => {
    state.flag = true;
    const body = validBody();
    // Un-tick exactly one statement — the gate is all-or-nothing (Aaron).
    body.declaration.confirmations[DECLARATION_STATEMENT_IDS[0]] = false;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { ok: boolean; html?: string };
    expect(json.ok).toBe(false);
    expect(json.html).toBeUndefined();
  });

  it("rejects a stale declarationVersion with 400", async () => {
    state.flag = true;
    const body = validBody();
    body.declaration.declarationVersion = "1999-01-01";
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });
});
