/**
 * HMRC fraud-prevention headers for the WEB_APP_VIA_SERVER connection method.
 *
 * ┌───────────────────────────────────────────────────────────────────────────────────────┐
 * │ READ THIS BEFORE REUSING ANY OF IT.                                                   │
 * │                                                                                       │
 * │ Sending these headers is a LEGAL requirement on every Making Tax Digital for Income   │
 * │ Tax call, and HMRC audits their AUTHENTICITY — not merely their format — as part of   │
 * │ granting production credentials. A command-line script has no end user, no browser    │
 * │ session of its own and no server tier, so several values simply cannot be produced    │
 * │ honestly here.                                                                        │
 * │                                                                                       │
 * │ Rather than quietly emit plausible-looking fakes, every header carries a `provenance`│
 * │ field, and each fabricated value is marked `// SYNTHETIC:` at its construction site.  │
 * │ `grep -rn SYNTHETIC lib/fraud-headers.ts` lists the complete set of things this       │
 * │ module makes up. Replace every one of them with a real measurement before any of this │
 * │ shape goes near production.                                                           │
 * └───────────────────────────────────────────────────────────────────────────────────────┘
 *
 * The one genuine win: the OAuth redirect drives a real browser into our own loopback
 * server, so the device-side values (user agent, screens, window size, timezone) are really
 * measured. Those are marked `browser`.
 */

import { createHash } from "node:crypto";
import {
  API_VERSIONS,
  FAKE_MFA,
  VENDOR_PRODUCT_NAME,
  VENDOR_VERSION,
  VENDOR_VERSION_KEY,
} from "./config";
import { hmrcFetch, type Secret, step } from "./hmrc-client";
import type { BrowserTelemetry } from "./callback-server";

export type Provenance =
  /** Genuinely measured in the real browser during the OAuth redirect. */
  | "browser"
  /** Genuinely measured on this machine. */
  | "server"
  /** FABRICATED — plausible shape, no real subject behind it. */
  | "synthetic";

export type FphHeader = {
  name: string;
  value: string;
  provenance: Provenance;
  note: string;
};

export type FphContext = {
  deviceId: string;
  browser?: BrowserTelemetry;
  publicIp: string;
  publicIpIsReal: boolean;
  clientPublicPort: number;
  /** Sandbox test-user id, standing in for an application user id we do not have. */
  userId: string;
};

// ── Value formatting ──────────────────────────────────────────────────────────

/** HMRC key-value structure: `a=1&b=2`, values percent-encoded. */
function kv(pairs: Record<string, string | number>): string {
  return Object.entries(pairs)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
}

/** `UTC+01:00` / `UTC-05:30`, from minutes east of UTC. */
export function utcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

/**
 * Minute precision, per the Gov-Client-Multi-Factor spec.
 *
 * Note the deliberate inconsistency with Gov-Client-Public-IP-Timestamp, which HMRC requires
 * at MILLISECOND precision. Two timestamps, two formats — an easy way to fail validation.
 */
export function mfaTimestamp(d: Date): string {
  return `${d.toISOString().slice(0, 16)}Z`;
}

// ── Public IP ─────────────────────────────────────────────────────────────────

/**
 * Best-effort public IP for this machine.
 *
 * Even when this succeeds it is the WRONG SUBJECT: HMRC wants the end user's public IP, and
 * in production that must come from the inbound request (`CF-Connecting-IP` on Workers), not
 * from the server asking what its own address is.
 */
export async function lookupPublicIp(): Promise<{ ip: string; real: boolean }> {
  try {
    const res = await fetch("https://api.ipify.org?format=json", {
      signal: AbortSignal.timeout(3000),
    });
    const data = (await res.json()) as { ip?: string };
    if (data.ip) return { ip: data.ip, real: true };
  } catch {
    /* fall through to the documentation-range placeholder */
  }
  // SYNTHETIC: RFC 5737 TEST-NET-2, used when the lookup fails so the header is still well-formed.
  return { ip: "198.51.100.0", real: false };
}

// ── Header construction ───────────────────────────────────────────────────────

export function buildFraudPreventionHeaders(ctx: FphContext): FphHeader[] {
  const b = ctx.browser;
  const headers: FphHeader[] = [];

  // SYNTHETIC: true of the TARGET Next.js/Workers topology, false of this CLI. Declared
  // because it is the method the real integration will use, and it drives which headers
  // HMRC expects — but no browser-via-our-server round trip backs this particular request.
  headers.push({
    name: "Gov-Client-Connection-Method",
    value: "WEB_APP_VIA_SERVER",
    provenance: "synthetic",
    note: "True of the target web app; this is a CLI",
  });

  headers.push(
    b
      ? {
          name: "Gov-Client-Browser-JS-User-Agent",
          value: b.userAgent,
          provenance: "browser",
          note: "Real navigator.userAgent from the OAuth callback",
        }
      : {
          // SYNTHETIC: browser JS was blocked, so no real user agent was ever observed.
          name: "Gov-Client-Browser-JS-User-Agent",
          value: "Mozilla/5.0 (unknown) hmrc-sandbox-test",
          provenance: "synthetic",
          note: "Browser JS blocked — no real user agent observed",
        },
  );

  headers.push({
    name: "Gov-Client-Device-ID",
    value: ctx.deviceId,
    provenance: "server",
    note: "Real UUID, stable across runs; production reads a first-party cookie",
  });

  if (FAKE_MFA) {
    // SYNTHETIC: no multi-factor authentication happens anywhere in this flow. HMRC defines
    // this header as MFA on YOUR software's login, and Quibo has no user login at all.
    // Off by default so the validator can tell us whether it is genuinely required.
    headers.push({
      name: "Gov-Client-Multi-Factor",
      value: kv({
        type: "OTHER",
        timestamp: mfaTimestamp(new Date()),
        "unique-reference": createHash("sha256").update(ctx.userId).digest("hex"),
      }),
      provenance: "synthetic",
      note: "No MFA exists in this flow — fabricated because HMRC_FPH_FAKE_MFA=1",
    });
  }

  headers.push({
    name: "Gov-Client-Public-IP",
    value: ctx.publicIp,
    provenance: ctx.publicIpIsReal ? "server" : "synthetic",
    note: ctx.publicIpIsReal
      ? "Real IP, WRONG SUBJECT — production must send the end user's IP"
      : "Lookup failed; RFC 5737 documentation address",
  });

  headers.push({
    name: "Gov-Client-Public-IP-Timestamp",
    value: new Date().toISOString(), // millisecond precision, as required
    provenance: "server",
    note: "Real capture time (milliseconds required)",
  });

  // SYNTHETIC: this is the browser's source port on a LOOPBACK connection, not the public
  // port seen by an internet-facing server after NAT.
  headers.push({
    name: "Gov-Client-Public-Port",
    value: String(ctx.clientPublicPort),
    provenance: "synthetic",
    note: "Loopback ephemeral port, not a public NAT port",
  });

  headers.push(
    b
      ? {
          name: "Gov-Client-Screens",
          value: kv({
            width: b.screenWidth,
            height: b.screenHeight,
            "scaling-factor": b.scalingFactor,
            "colour-depth": b.colourDepth,
          }),
          provenance: "browser",
          note: "Real screen.* and devicePixelRatio",
        }
      : {
          // SYNTHETIC: no browser reported in, so these dimensions describe nothing.
          name: "Gov-Client-Screens",
          value: kv({ width: 1920, height: 1080, "scaling-factor": 1, "colour-depth": 24 }),
          provenance: "synthetic",
          note: "Browser JS blocked — invented dimensions",
        },
  );

  headers.push(
    b
      ? {
          name: "Gov-Client-Timezone",
          value: utcOffset(b.timezoneOffsetMinutes),
          provenance: "browser",
          note: "Real browser timezone offset",
        }
      : {
          name: "Gov-Client-Timezone",
          value: utcOffset(-new Date().getTimezoneOffset()),
          provenance: "server",
          note: "This machine's timezone (browser JS blocked)",
        },
  );

  // SYNTHETIC: Quibo has no user accounts, so there is no application user id to report.
  // The sandbox test-user id is the closest honest stand-in, and it is still a stand-in.
  headers.push({
    name: "Gov-Client-User-IDs",
    value: kv({ "quibo-sandbox-smoke": ctx.userId }),
    provenance: "synthetic",
    note: "Quibo has no user accounts — sandbox test-user id substituted",
  });

  headers.push(
    b
      ? {
          name: "Gov-Client-Window-Size",
          value: kv({ width: b.windowWidth, height: b.windowHeight }),
          provenance: "browser",
          note: "Real innerWidth/innerHeight",
        }
      : {
          // SYNTHETIC: no browser window was ever measured.
          name: "Gov-Client-Window-Size",
          value: kv({ width: 1280, height: 800 }),
          provenance: "synthetic",
          note: "Browser JS blocked — invented window size",
        },
  );

  // SYNTHETIC: describes a single hop where both ends are this one machine. A real
  // deployment has a genuine client → edge → origin chain to report.
  headers.push({
    name: "Gov-Vendor-Forwarded",
    value: kv({ by: ctx.publicIp, for: ctx.publicIp }),
    provenance: "synthetic",
    note: "Single hop; both ends are this machine",
  });

  // SYNTHETIC: Quibo has no licensing model, so there is no licence key to hash.
  headers.push({
    name: "Gov-Vendor-License-IDs",
    value: kv({ quibo: createHash("sha256").update("quibo-hmrc-sandbox-test").digest("hex") }),
    provenance: "synthetic",
    note: "No licensing model exists — hash of a fixed dev string",
  });

  headers.push({
    name: "Gov-Vendor-Product-Name",
    value: encodeURIComponent(VENDOR_PRODUCT_NAME),
    provenance: "server",
    note: "Real product name",
  });

  // SYNTHETIC: there is no server tier here, so this repeats the client IP. In production
  // these two MUST differ — the vendor IP is the server the device connected to.
  headers.push({
    name: "Gov-Vendor-Public-IP",
    value: ctx.publicIp,
    provenance: "synthetic",
    note: "No server tier — duplicates the client IP; production must differ",
  });

  headers.push({
    name: "Gov-Vendor-Version",
    value: kv({ [VENDOR_VERSION_KEY]: VENDOR_VERSION }),
    provenance: "server",
    note: "Real script version",
  });

  return headers;
}

export function toHeaderRecord(headers: FphHeader[]): Record<string, string> {
  return Object.fromEntries(headers.map((h) => [h.name, h.value]));
}

export function countSynthetic(headers: FphHeader[]): number {
  return headers.filter((h) => h.provenance === "synthetic").length;
}

/** Prints the honesty banner and the per-header provenance table, synthetic first. */
export function printProvenanceTable(stepNo: number, headers: FphHeader[]): void {
  const synthetic = countSynthetic(headers);

  step(stepNo, "── FRAUD-PREVENTION HEADERS — SMOKE TEST ONLY ─────────────────────────");
  step(stepNo, "These values demonstrate FORMAT compliance, not AUTHENTICITY.");
  step(stepNo, `${synthetic} of ${headers.length} are synthetic placeholders with no real subject behind them.`);
  step(stepNo, "Emitting this set from production would be a false declaration to HMRC.");
  step(stepNo, "Grep lib/fraud-headers.ts for SYNTHETIC to see every fabricated value.");
  step(stepNo, "───────────────────────────────────────────────────────────────────────");

  const order: Provenance[] = ["synthetic", "server", "browser"];
  const width = Math.max(...headers.map((h) => h.name.length));
  for (const provenance of order) {
    for (const h of headers.filter((x) => x.provenance === provenance)) {
      step(stepNo, `  ${h.name.padEnd(width)}  ${provenance.padEnd(9)}  ${h.note}`);
    }
  }
}

// ── HMRC's own validator ──────────────────────────────────────────────────────

export type FphVerdict = {
  code: string;
  message: string;
  specVersion?: string;
  errors?: Array<{ code: string; message: string; headers?: string[] }>;
};

/**
 * Submits the headers to HMRC's validator, which checks the request made TO IT.
 *
 * Application-restricted with no scopes, so the client_credentials token from step [2] is
 * the right one here — not the user token.
 */
export async function validateFraudPreventionHeaders(
  stepNo: number,
  appToken: Secret,
  headers: FphHeader[],
): Promise<FphVerdict | null> {
  const res = await hmrcFetch({
    path: "/test/fraud-prevention-headers/validate",
    version: API_VERSIONS.fraudPreventionHeaders,
    token: appToken,
    extraHeaders: toHeaderRecord(headers),
  });

  step(stepNo, `GET /test/fraud-prevention-headers/validate → status ${res.status} ${res.statusText}`);

  if (!res.json) {
    step(stepNo, `body: ${res.bodyText}`);
    return null;
  }

  const verdict = res.json as FphVerdict;
  step(stepNo, `validator → ${verdict.code ?? "?"}${verdict.specVersion ? ` (spec ${verdict.specVersion})` : ""}`);
  if (verdict.message) step(stepNo, `"${verdict.message}"`);
  for (const e of verdict.errors ?? []) {
    step(stepNo, `  ${e.code}  ${(e.headers ?? []).join(", ")} — ${e.message}`);
  }
  step(stepNo, "NOTE: a format verdict. It says nothing about whether the values are TRUE.");

  return verdict;
}

/** Per-header feedback on the calls we actually made to a given API. */
export async function fetchValidationFeedback(
  stepNo: number,
  appToken: Secret,
  api: "cis-deductions-mtd" | "business-details-mtd",
): Promise<void> {
  const res = await hmrcFetch({
    path: `/test/fraud-prevention-headers/${api}/validation-feedback?connectionMethod=WEB_APP_VIA_SERVER`,
    version: API_VERSIONS.fraudPreventionHeaders,
    token: appToken,
  });

  step(stepNo, `GET …/${api}/validation-feedback → status ${res.status} ${res.statusText}`);
  if (res.bodyText.trim()) step(stepNo, res.bodyText.slice(0, 1500));
}
