/**
 * A Server Component may not pass a FUNCTION as a JSX prop.
 *
 * WHY. Everything under `app/` is a Server Component unless it declares
 * `"use client"`. React cannot serialise a function across that boundary, so
 * `<ClientThing onDone={() => {}} />` in such a file does not render an inert
 * handler — it THROWS during the Server Components render: "Event handlers
 * cannot be passed to Client Component props". In production React deliberately
 * masks that message, so the browser sees only the minified React error #441
 * plus a `digest`, and the route returns a 500. The real message exists only in
 * the server log.
 *
 * WHY NOTHING ELSE CATCHES IT. The types are perfectly valid, so `tsc` passes.
 * The component tests mount the client component DIRECTLY, so there is no RSC
 * boundary in jsdom for the violation to cross, and the whole suite passes.
 * `next build` compiles it happily because the fault is at render time. CI is
 * green end to end while the page is dead for every visitor.
 *
 * WHAT IT ALREADY COST. `app/upload/[token]/page.tsx` — the tokenised upload
 * link, which is the campaign's own journey and the page the calculator sends
 * every captured lead to by document navigation — carried this:
 *
 *     <CisStatementUploadForm
 *       ownership={{ kind: "token", token }}
 *       onDone={() => {}}
 *       onSkip={() => {}}
 *     />
 *
 * The two no-ops were deliberate and even carried a comment explaining that the
 * page had no next step to advance to. That reasoning was sound; the mistake was
 * believing a no-op is cheaper than a real function. It is the same function to
 * React. Every subbie who submitted their email and phone number was handed a
 * 500 immediately afterwards, on the page holding the upload they had just been
 * asked for.
 *
 * THE RULE. In `app/`, a file without `"use client"` may not pass an arrow or
 * function expression as a prop. Make the prop optional and OMIT it, or move the
 * interactive part into a Client Component. Never stub it with `() => {}`.
 *
 * SCOPE. `app/` only, where "no `use client`" reliably means "Server
 * Component". A component under `components/` without the directive may still
 * only ever be rendered from a client parent, so the same inference would be
 * wrong there. Server actions are exempt by construction: they live in files
 * marked `"use server"` and are passed as references, not inline literals.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const APP_DIR = join(process.cwd(), "app");

/** Every non-test .tsx under app/. */
function tsxFilesIn(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...tsxFilesIn(full));
      continue;
    }
    if (!entry.endsWith(".tsx")) continue;
    if (entry.includes(".test.")) continue;
    out.push(full);
  }
  return out;
}

/** Comments quote the very pattern this guards, so they must not be scanned. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function isClientComponent(source: string): boolean {
  return /^\s*["']use client["']/m.test(source);
}

/**
 * A JSX prop whose value opens with a function literal. Deliberately matches
 * ANY prop name rather than an `on*` allow-list: `render` (Base UI's
 * polymorphism prop) and `action` carry functions too, and a future prop name
 * nobody predicted fails exactly the same way at render time.
 */
const FUNCTION_PROP =
  /\b([A-Za-z_$][\w$]*)\s*=\s*\{\s*(?:async\s+)?(?:\([^)]*\)\s*=>|[\w$]+\s*=>|function\b)/g;

describe("server components never pass function props", () => {
  it("finds no arrow or function-expression prop in any app/ server component", () => {
    const offenders: string[] = [];

    for (const file of tsxFilesIn(APP_DIR)) {
      const source = readFileSync(file, "utf8");
      if (isClientComponent(source)) continue;

      const scannable = withoutComments(source);
      for (const match of scannable.matchAll(FUNCTION_PROP)) {
        const line = scannable.slice(0, match.index).split("\n").length;
        const relative = file.slice(process.cwd().length + 1);
        offenders.push(`${relative}:${line} — ${match[1]}={…}`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("the matcher recognises the shape that actually shipped", () => {
    // Guards the guard: if FUNCTION_PROP stopped matching, the test above would
    // pass vacuously against a broken tree. This is the exact markup from
    // app/upload/[token]/page.tsx before the fix.
    const shipped = `<CisStatementUploadForm
        ownership={{ kind: "token", token }}
        onDone={() => {}}
        onSkip={() => {}}
      />`;
    const names = [...shipped.matchAll(FUNCTION_PROP)].map((m) => m[1]);
    expect(names).toEqual(["onDone", "onSkip"]);
  });

  it("does not flag an object or a value prop", () => {
    const fine = `<Form ownership={{ kind: "token", token }} count={2} label={name} />`;
    expect([...fine.matchAll(FUNCTION_PROP)]).toEqual([]);
  });
});
