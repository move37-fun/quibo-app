/**
 * HTTP client, secret handling, and response classification for the HMRC sandbox smoke test.
 *
 * Two things here carry the weight of the whole exercise:
 *
 *   1. `Secret` + `scrub()` make "never print a secret" MECHANICAL rather than a rule someone
 *      has to remember. A Secret stringifies to a redaction marker, and every printed line
 *      passes through scrub() on the way out, so leaking one now takes two mistakes.
 *
 *   2. `classify()` distinguishes "not subscribed" from "subscribed but no data". Those two
 *      states are easy to confuse — one is a 403 and the other a 404, but HMRC reuses the
 *      same error code for genuinely-missing-data and wrong-URL — and telling them apart is
 *      the entire point of running this.
 */

import { BASE_URL } from "./config";

// ── Secrets ───────────────────────────────────────────────────────────────────

/** value → label, for masking. Populated as each secret is obtained. */
const knownSecrets = new Map<string, string>();

/**
 * Registers a value to be masked in ALL printed output from here on.
 *
 * Short values are ignored: masking something like "1" would corrupt every line of output,
 * and a 3-character secret is not a secret worth protecting anyway.
 */
export function registerSecret(value: string, label: string): void {
  if (value.length < 8) return;
  knownSecrets.set(value, label);
}

/** Replaces every registered secret with a redaction marker. Applied inside step()/printBody(). */
export function scrub(text: string): string {
  let out = text;
  for (const [value, label] of knownSecrets) {
    // split/join rather than RegExp: secrets can contain regex metacharacters.
    out = out.split(value).join(`‹redacted:${label}›`);
  }
  return out;
}

/**
 * Opaque wrapper so a secret can never be accidentally interpolated into a log line.
 *
 * `toString`/`toJSON` both redact, which also stops `JSON.stringify(session)` leaking a token.
 * Grep for `.reveal()` to audit every place a secret legitimately escapes the wrapper.
 */
export class Secret {
  readonly #value: string;
  readonly label: string;

  constructor(value: string, label: string) {
    this.#value = value;
    this.label = label;
    registerSecret(value, label);
  }

  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return `‹redacted:${this.label}›`;
  }

  toJSON(): string {
    return `‹redacted:${this.label}›`;
  }
}

// ── Output ────────────────────────────────────────────────────────────────────

/** Labelled output in the `[n] ` runbook style, scrubbed on the way out. */
export function step(n: number, message: string): void {
  console.log(`[${n}] ${scrub(message)}`);
}

/**
 * Prints WITHOUT scrubbing. The single sanctioned exception to the redaction rule.
 *
 * It exists for exactly one case: the sandbox test user's password at step [4]. That
 * password is registered as a secret (it is written to the session cache, and we do not
 * want it echoed inside an error body), but the operator physically cannot complete the
 * browser sign-in without reading it. Scrubbing it would make steps [4]-[10] impossible.
 *
 * Grep for `printDeliberately` to audit every unscrubbed line. There should be one.
 */
export function printDeliberately(n: number, message: string): void {
  console.log(`[${n}] ${message}`);
}

/** Prints a response body, truncated and scrubbed. */
export function printBody(n: number, bodyText: string, maxChars = 1200): void {
  const shown = bodyText.length > maxChars ? `${bodyText.slice(0, maxChars)}\n… (truncated)` : bodyText;
  for (const line of scrub(shown).split("\n")) {
    console.log(`[${n}]   ${line}`);
  }
}

// ── Fetch ─────────────────────────────────────────────────────────────────────

export type HmrcResponse = {
  status: number;
  statusText: string;
  /**
   * X-CorrelationId. Required on CIS / Business Details 200 AND 404 responses; the API
   * platform gateway does not emit it. That asymmetry is what lets classify() tell a
   * service-generated "no data" 404 from a gateway "no such route" 404.
   */
  correlationId?: string;
  headers: Headers;
  /** Already scrubbed — safe to print directly. */
  bodyText: string;
  /** Undefined when the response was not JSON (e.g. an HTML gateway error page). */
  json?: unknown;
};

export type HmrcRequest = {
  method?: "GET" | "POST";
  path: string;
  /** Becomes `Accept: application/vnd.hmrc.<version>+json`. */
  version: string;
  /** The ONLY place an Authorization header is set. */
  token?: Secret;
  govTestScenario?: string;
  /** Fraud-prevention headers land here. */
  extraHeaders?: Record<string, string>;
  jsonBody?: unknown;
};

export async function hmrcFetch(opts: HmrcRequest): Promise<HmrcResponse> {
  const headers: Record<string, string> = {
    Accept: `application/vnd.hmrc.${opts.version}+json`,
    ...opts.extraHeaders,
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token.reveal()}`;
  if (opts.govTestScenario) headers["Gov-Test-Scenario"] = opts.govTestScenario;
  if (opts.jsonBody !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${BASE_URL}${opts.path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.jsonBody === undefined ? undefined : JSON.stringify(opts.jsonBody),
  });

  const raw = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(raw) as unknown;
  } catch {
    json = undefined;
  }

  return {
    status: res.status,
    statusText: res.statusText,
    correlationId: res.headers.get("X-CorrelationId") ?? undefined,
    headers: res.headers,
    bodyText: scrub(raw),
    json,
  };
}

// ── Classification ────────────────────────────────────────────────────────────

export type Outcome =
  | "PASS_DATA"
  | "PASS_NO_DATA"
  | "FAIL_NOT_SUBSCRIBED"
  | "FAIL_SCOPE"
  | "FAIL_NOT_AUTHORISED_FOR_NINO"
  | "FAIL_WRONG_TOKEN_TYPE"
  | "FAIL_AUTH"
  | "FAIL_ROUTE"
  | "FAIL_ACCEPT"
  | "FAIL_BAD_SCENARIO"
  | "FAIL_OTHER";

export type Classification = {
  outcome: Outcome;
  /** HMRC's error code from the body, when there was one. */
  code?: string;
  /** One line explaining what this outcome means for the question we are asking. */
  explain: string;
};

/** Pulls HMRC's `{ code, message }` error shape out of a response body. */
function errorCode(res: HmrcResponse): string | undefined {
  if (res.json && typeof res.json === "object" && "code" in res.json) {
    const c = (res.json as { code?: unknown }).code;
    if (typeof c === "string") return c;
  }
  return undefined;
}

export function isPass(outcome: Outcome): boolean {
  return outcome === "PASS_DATA" || outcome === "PASS_NO_DATA";
}

/**
 * Maps an HMRC response onto what it tells us about ACCESS, which is not the same question
 * as whether the call returned data. A 404 from the CIS service is a pass; a 404 from the
 * gateway is a failure; and a 403 that looks like a permissions problem is usually a missing
 * portal subscription.
 */
export function classify(res: HmrcResponse): Classification {
  const code = errorCode(res);

  if (res.status >= 200 && res.status < 300) {
    return { outcome: "PASS_DATA", code, explain: "Success — subscription, scope and token all good." };
  }

  switch (res.status) {
    case 400:
      if (code === "RULE_INCORRECT_GOV_TEST_SCENARIO") {
        return {
          outcome: "FAIL_BAD_SCENARIO",
          code,
          explain: "The Gov-Test-Scenario value is not supported by this endpoint version.",
        };
      }
      break;

    case 401:
      if (code === "INCORRECT_ACCESS_TOKEN_TYPE") {
        return {
          outcome: "FAIL_WRONG_TOKEN_TYPE",
          code,
          explain:
            "An application-restricted token was used on a user-restricted endpoint. That is a bug in this script, not a portal problem.",
        };
      }
      return {
        outcome: "FAIL_AUTH",
        code,
        explain: "Token missing, expired or rejected. Re-run with --fresh to re-authorise.",
      };

    case 403:
      if (code === "RESOURCE_FORBIDDEN") {
        return {
          outcome: "FAIL_NOT_SUBSCRIBED",
          code,
          explain:
            "The OAuth token's application is NOT SUBSCRIBED to this API. This is a Developer Hub setting — no code change can work around it.",
        };
      }
      if (code === "INVALID_SCOPE") {
        return {
          outcome: "FAIL_SCOPE",
          code,
          explain: "The token does not carry the scope this endpoint requires.",
        };
      }
      return {
        outcome: "FAIL_NOT_AUTHORISED_FOR_NINO",
        code,
        explain:
          "Reached the service, which refused us for THIS taxpayer. Subscription and token are therefore fine.",
      };

    case 404:
      // The discriminator. Both cases carry MATCHING_RESOURCE_NOT_FOUND, but only the
      // MTD microservice stamps X-CorrelationId — the gateway does not.
      if (res.correlationId) {
        return {
          outcome: "PASS_NO_DATA",
          code,
          explain:
            "The MTD service answered 'no data for this taxpayer'. Access is PROVEN — this is a pass, not a failure.",
        };
      }
      return {
        outcome: "FAIL_ROUTE",
        code,
        explain:
          "No X-CorrelationId, so this came from the API gateway — we never reached the service. Most likely the app is NOT SUBSCRIBED to this API (the gateway has no route for it); failing that, the path or the Accept version is wrong.",
      };

    case 406:
      return {
        outcome: "FAIL_ACCEPT",
        code,
        explain: "Accept header rejected — wrong vnd.hmrc version for this endpoint.",
      };
  }

  return {
    outcome: "FAIL_OTHER",
    code,
    explain: `Unexpected ${res.status} ${res.statusText}.`,
  };
}
