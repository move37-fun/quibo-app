import { expect, it } from "vitest";
import { authorizeCorpusRunner, isCorpusCommand } from "./runner-guard";

const env = {
  AI_CORPUS_TARGET: "staging",
  BASE_URL: "https://staging.quibo.co.uk",
  SUPABASE_URL: "https://jrfyfzmvrepjnlefimwm.supabase.co",
  AI_CORPUS_RUN_TOKEN: "s".repeat(48),
  AI_CORPUS_ACTOR_ID: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const request = new Request(
  "https://staging.quibo.co.uk/api/internal/ai-corpus",
  {
    method: "POST",
    headers: { authorization: `Bearer ${env.AI_CORPUS_RUN_TOKEN}` },
  },
);

it("authorizes only the pinned staging host, test project, and bearer secret", () => {
  expect(authorizeCorpusRunner(request, env)).toEqual({
    ok: true,
    actorId: env.AI_CORPUS_ACTOR_ID,
  });
  expect(
    authorizeCorpusRunner(request, { ...env, AI_CORPUS_TARGET: "" }).ok,
  ).toBe(false);
  expect(
    authorizeCorpusRunner(request, { ...env, BASE_URL: "https://quibo.co.uk" })
      .ok,
  ).toBe(false);
  expect(
    authorizeCorpusRunner(request, {
      ...env,
      SUPABASE_URL: "https://symmsokstcriudmhjdna.supabase.co",
    }).ok,
  ).toBe(false);
  expect(
    authorizeCorpusRunner(new Request(request.url, { method: "POST" }), env).ok,
  ).toBe(false);
  expect(
    authorizeCorpusRunner(
      new Request(request.url, {
        method: "POST",
        headers: { authorization: "Bearer wrong" },
      }),
      env,
    ).ok,
  ).toBe(false);
});

it("allows loopback only with a separate local target and the test Supabase project", () => {
  const local = {
    ...env,
    AI_CORPUS_TARGET: "local",
    BASE_URL: "http://127.0.0.1:3000",
  };
  const req = new Request("http://127.0.0.1:3000/api/internal/ai-corpus", {
    headers: { authorization: `Bearer ${env.AI_CORPUS_RUN_TOKEN}` },
  });
  expect(authorizeCorpusRunner(req, local).ok).toBe(true);
  expect(
    authorizeCorpusRunner(req, {
      ...local,
      BASE_URL: "http://192.168.1.2:3000",
    }).ok,
  ).toBe(false);
  expect(
    authorizeCorpusRunner(req, {
      ...local,
      SUPABASE_URL: "https://symmsokstcriudmhjdna.supabase.co",
    }).ok,
  ).toBe(false);
});

it("allows only the seven corpus commands, never prompt publication", () => {
  for (const command of [
    "create_case",
    "upload",
    "start",
    "advance",
    "results",
    "save_report",
    "link",
  ])
    expect(isCorpusCommand(command)).toBe(true);
  expect(isCorpusCommand("publish_prompt")).toBe(false);
  expect(isCorpusCommand("charge")).toBe(false);
});
