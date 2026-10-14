import { createHash, timingSafeEqual } from "node:crypto";

export const CORPUS_COMMANDS = [
  "create_case",
  "upload",
  "start",
  "advance",
  "results",
  "save_report",
  "link",
] as const;
export type CorpusCommand = (typeof CORPUS_COMMANDS)[number];

export function isCorpusCommand(value: unknown): value is CorpusCommand {
  return (
    typeof value === "string" &&
    CORPUS_COMMANDS.some((command) => command === value)
  );
}

export interface CorpusRunnerEnv {
  AI_CORPUS_TARGET?: string;
  BASE_URL?: string;
  SUPABASE_URL?: string;
  AI_CORPUS_RUN_TOKEN?: string;
  AI_CORPUS_ACTOR_ID?: string;
}

export type CorpusRunnerGate =
  | { ok: true; actorId: string }
  | {
      ok: false;
      status: 401 | 404 | 503;
      code: "unauthorized" | "not_found" | "unavailable";
    };

const TEST_PROJECT = "https://jrfyfzmvrepjnlefimwm.supabase.co";
const STAGING_URL = "https://staging.quibo.co.uk";
const LOCAL_URL = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function equalSecret(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a).digest();
  const digestB = createHash("sha256").update(b).digest();
  return timingSafeEqual(digestA, digestB);
}

/** A copied production configuration fails before any service-role client is read. */
export function authorizeCorpusRunner(
  request: Request,
  env: CorpusRunnerEnv,
): CorpusRunnerGate {
  const targetAllowed =
    env.AI_CORPUS_TARGET === "staging"
      ? env.BASE_URL === STAGING_URL
      : env.AI_CORPUS_TARGET === "local" && LOCAL_URL.test(env.BASE_URL ?? "");
  if (
    !targetAllowed ||
    env.SUPABASE_URL !== TEST_PROJECT ||
    new URL(request.url).origin !== env.BASE_URL
  )
    return { ok: false, status: 404, code: "not_found" };
  if (
    !env.AI_CORPUS_RUN_TOKEN ||
    env.AI_CORPUS_RUN_TOKEN.length < 32 ||
    !env.AI_CORPUS_ACTOR_ID ||
    !UUID.test(env.AI_CORPUS_ACTOR_ID)
  )
    return { ok: false, status: 503, code: "unavailable" };
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!equalSecret(presented, env.AI_CORPUS_RUN_TOKEN))
    return { ok: false, status: 401, code: "unauthorized" };
  return { ok: true, actorId: env.AI_CORPUS_ACTOR_ID };
}
