#!/usr/bin/env node
/**
 * Fails if a British-spelled name appears in code we own.
 *
 * Scope is deliberately narrow: this reads DECLARATIONS (including
 * destructuring patterns and function parameter names), IMPORT PATHS,
 * SUPABASE TABLE REFERENCES and FILENAMES only. `admin_audit_log.action`
 * values survive because they are plain string literals inside a type
 * union, never scanned as declarations: that vocabulary is frozen.
 *
 * COMMENTS and STRINGS are stripped by a single-pass scanner (see scan()
 * below) before either check runs, because independent regex passes cannot
 * get comment/string/template ordering right: strip comments first and a
 * STRING containing a block-comment opener silently swallows everything up
 * to the next real closer, anywhere later in the file (this happened for
 * real: config/hmrc-boxes.test.ts:644 builds a docblock-locating string
 * from that exact sequence, and it hid a stretch of code from an earlier
 * version of this guard); strip strings first and a REGEX LITERAL
 * containing an apostrophe or a comment containing a quote gets misread as
 * opening a string; and a TEMPLATE LITERAL NESTED inside another
 * template's interpolation has its own backtick, which a scanner that
 * does not track nesting misreads as the OUTER template's closing
 * delimiter (this also happened for real: lib/whatsapp/templates.ts
 * builds a Basic-auth header from a template nested inside another
 * template's interpolation, and it corrupted the scan for a stretch of
 * the file after it, in that file and three others). scan() tracks line
 * comments, block comments, single- and double-quoted strings, template
 * literals, template interpolations and regex literals with an explicit
 * STACK, not a flat state: opening a template pushes a "template" frame;
 * an interpolation opener inside one pushes an "interpolation" frame and
 * returns to normal code scanning (so an interpolation's content,
 * including any string, comment, nested template or regex literal inside
 * it, is scanned exactly like top-level code); a closing brace only
 * closes the interpolation and pops its frame once the interpolation's
 * own brace depth returns to zero, so an object literal or block
 * statement's braces inside it are never mistaken for the closer; a
 * backtick inside an interpolation opens ANOTHER template (a nested
 * template): push another template frame, whose own closing backtick pops
 * only that frame. This is what makes "a delimiter that only looks like a
 * boundary because it sits inside another literal" (a quote inside a
 * comment, a comment opener inside a string, a backtick inside an
 * interpolation) provably unable to be misread, rather than merely
 * unlikely to be. It emits two views, always the same length as the input
 * with newlines preserved, so a reported line number is always the real
 * source line:
 *   - codeOnly: comments AND template-literal-text CONTENTS (the parts of
 *     a template outside any `${...}`) blanked, along with string/regex
 *     contents. Interpolation content is real code and is kept. Used for
 *     the declaration scan, which only cares about keywords and names.
 *   - commentsStripped: comments blanked, string/template-text/
 *     interpolation contents kept intact (regex contents blanked too: a
 *     path or table name never lives in a regex literal). Used for the
 *     from/import/table scan.
 *
 * JSX TEXT IS NOT STRIPPED. A JSX text node like `read from 'the previous
 * tax year'` matches the from/import regex exactly the way a comment
 * would, so the from/import/table scan additionally rejects any captured
 * value that contains whitespace: a module specifier or a Supabase table
 * name never contains a space, and a British prose phrase almost always
 * does. That closes the realistic risk without needing a JSX parser.
 *
 * The from/import scan also catches Supabase `.from("table_name")` calls,
 * not just ES import statements. That is deliberate: a database table name
 * is code under this rule too, so `categorize_proposals` and
 * `return_authorizations` are meant to fail here until they are renamed
 * (Task 7). A dot immediately before the matched keyword means a table
 * call; anything else means a real import. Such findings are labelled
 * `table`, not `import`, so grepping the reported file:line finds what the
 * label says it will.
 *
 * The declaration scan is keyword-anchored: `function|const|let|var|class
 * |type|interface|enum NAME`, plus two further syntactically anchored
 * forms that carry no prose risk: a destructuring pattern's declared local
 * names after const/let/var (`{ a, b: c, ...d }` or `[a, b]`, a
 * colon-prefixed token is the key being renamed FROM and is excluded, a
 * default value after "=" is looser and may occasionally be picked up
 * too, which costs an inaccurate "declares" label but never a prose false
 * positive), and a `function`-keyword parameter list's names (a type
 * annotation or default value is never mistaken for the name, since a
 * plain parameter is only ever its leading identifier).
 *
 * A CLEAN RUN THEREFORE PROVES: no British names in keyword-prefixed
 * declarations, destructuring patterns, function parameters, import paths,
 * Supabase table references or filenames, INCLUDING any of those written
 * inside a template-literal interpolation (interpolation content is
 * scanned as real code, not opaque text, so a declaration written there,
 * however unusual, is visible to the same three declaration passes as
 * top-level code). IT DOES NOT PROVE: the absence of British object-literal
 * properties or class members (both deliberately out of scope: without
 * JSX-aware parsing, extending to those invites prose false positives,
 * which is worse than a gap), nor arrow-function parameter lists (no
 * keyword anchors them), nor anything the two accepted heuristics can
 * misread: the regex-versus-division decision (a rare construct like
 * `if (x) /re/.test(y)` right after a closing paren would be
 * misclassified as division), and the `function`-keyword parameter list's
 * location (found via the first opening paren after the keyword, which a
 * generic constraint containing its own parenthesized function type could
 * fool). Neither has an occurrence in this repo as of this writing.
 *
 * TWO FURTHER LIMITS, both about WHERE it looks rather than what it parses,
 * and both wide enough that a clean run must not be read as "the repo has
 * no British names left":
 *
 *   1. THE SCANNED SURFACE IS THE TEN `ROOTS` BELOW PLUS `middleware.ts`,
 *      AND NOTHING ELSE. Root-level config is therefore unscanned:
 *      next.config.ts, open-next.config.ts, vitest.config.ts and
 *      playwright.config.ts are all invisible to it, as are
 *      supabase/migrations/** and .claude/**. A British name introduced in
 *      any of those passes a clean run. hmrc-sandbox-test/ is excluded on
 *      purpose (see the ROOTS comment); the rest are simply not covered.
 *
 *   2. A NAME CARRIED IN A STRING LITERAL IS INVISIBLE unless that string
 *      is an import specifier or a Supabase `.from()` table call, which are
 *      the only two string forms scanned. The live examples, each a real
 *      name in this repo that this guard cannot see: env-var KEYS (read as
 *      `readEnv("...")`), Supabase COLUMN names (which reach the client as
 *      strings in select lists, filters and row shapes, never as
 *      declarations), and `fetch()` route paths. This is what keeps the
 *      deliberately-deferred `authorised_at` column honest: it is British,
 *      it is still in the code, and a clean run says nothing about it. It
 *      is also why the frozen audit vocabulary in lib/admin/audit.ts and
 *      lib/admin/status.ts survives without needing an ALLOW entry.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// hmrc-sandbox-test/ is deliberately EXCLUDED: it is a standalone project the
// app never imports (CLAUDE.md's HMRC MTD ITSA section), so it is out of
// scope for this repo's naming rule the same way it is out of scope for
// everything else that governs app code.
const ROOTS = [
  "app",
  "components",
  "config",
  "lib",
  "emails",
  "scripts",
  "test",
  "e2e",
  "hooks",
  "worker",
];
const EXTRA = ["middleware.ts"];
const EXTS = [".ts", ".tsx", ".mts", ".mjs"];

// British forms that are wrong in a NAME. Chosen to avoid false positives:
// "analysis" is correct in both, so only the verb "analyse" is listed, and
// "enrolled"/"fulfilled" are correct in both, so neither stem appears.
// ⚠️ NOT ALL OF THEM ARE SAFE, and the list should not be read as if they
// were: these are substring matches, so "programme" also matches the
// AMERICAN "programmer" and "programmed". A name like `programmedAt` or
// `programmerId` would be reported as British and would be wrong. There is
// no such name in the repo today, which is why the entry stays; if one is
// ever introduced it needs an ALLOW entry, not a silent deletion from here.
const BRITISH = [
  "normalis",
  "categoris",
  "organis",
  "initialis",
  "serialis",
  "authoris",
  "sanitis",
  "summaris",
  "recognis",
  "analyse",
  "colour",
  "behaviour",
  "favour",
  "licence",
  "centre",
  "defence",
  "programme",
  "cancelled",
  "cancelling",
  "labelled",
  "labelling",
  "modelling",
  "travelling",
];
const BRITISH_RE = new RegExp(BRITISH.join("|"), "i");

// Names we do not own. Substring match against the offending name.
// Task 6 appends two temporary shim paths here once it lands.
const ALLOW = [
  // ⚠️ THESE THREE EXEMPT NOTHING, and are kept as documentation rather than
  // as mechanism. Each is already AMERICAN, so it can never match BRITISH_RE
  // and can never reach this list; deleting them would change no result. They
  // are here because CLAUDE.md's naming section names these exact three as
  // external identifiers that must keep their source spelling, and a reader
  // who finds them here learns that the rule was considered and declined
  // rather than overlooked. Do not add a NEW entry of this kind: a live
  // exemption and a note are different things, and mixing them makes the list
  // impossible to audit. Everything below this block is a real exemption.
  "organizeImports",
  "unoptimized",
  "authorization-code",
  // TEMPORARY, and the only British filenames that should exist under app/.
  // Both are compatibility shims keeping the pre-rename URL answering for one
  // release, so a browser tab loaded before the deploy does not 404 on the
  // request that authorises a return and takes the filing fee. Their own tests
  // live beside them. Remove these two entries together with the shims in the
  // contract release: see docs/superpowers/plans/2026-09-14-american-english-code.md,
  // Task 8. If either entry outlives its shim, the guard silently stops watching
  // a path that is no longer exempt.
  "app/api/dashboard/authorise/",
  "[batchId]/categorise/",
];

// ---------------------------------------------------------------------
// Single-pass scanner. See the header comment for why this replaced two
// independent regex passes.
// ---------------------------------------------------------------------

const CODE = 0,
  LINE_COMMENT = 1,
  BLOCK_COMMENT = 2,
  SINGLE = 3,
  DOUBLE = 4,
  TEMPLATE_TEXT = 5,
  REGEX = 6;

// Keywords after which a "/" is a regex literal, not division. Determined
// by the last significant token seen in CODE mode; anything not in this
// set, and not an identifier/number/closing bracket/string, also starts a
// regex (an operator or punctuation can never precede a division).
const REGEX_CONTEXT_WORDS = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);
const isIdentChar = (ch) => /[A-Za-z0-9_$]/.test(ch);

/**
 * Walk `src` once, tracking which lexical region each character is in, and
 * produce two masked views of the same length (newlines always preserved,
 * everything else masked to a space where hidden). See the header comment
 * for what each view is for and why template literals need a STACK, not a
 * flat state, to nest correctly.
 */
function scan(src) {
  const n = src.length;
  const codeOnly = new Array(n);
  const commentsStripped = new Array(n);

  let mode = CODE;
  let lastSig = ""; // last significant (non-whitespace) char seen in CODE mode
  let word = ""; // current run of identifier characters in CODE mode
  let lastWord = ""; // most recently completed identifier/keyword
  let inCharClass = false; // only meaningful while mode === REGEX

  // Stack of open template/interpolation frames, innermost last. The
  // string "template" means: we are (or, once the frame below is active
  // again, will be) inside a template's literal TEXT. A number >= 0 means:
  // we are inside an open ${...} interpolation, at this brace depth; the
  // next unmatched "}" at depth 0 is the interpolation's own closer, not a
  // nested object literal's or block statement's.
  const stack = [];

  const mask = (ch) => (ch === "\n" ? "\n" : " ");
  const writeBoth = (i, ch, keepInCommentsStripped) => {
    codeOnly[i] = mask(ch);
    commentsStripped[i] = keepInCommentsStripped ? ch : mask(ch);
  };
  const writeSame = (i, ch) => {
    codeOnly[i] = ch;
    commentsStripped[i] = ch;
  };

  let i = 0;
  while (i < n) {
    const c = src[i];
    const next = i + 1 < n ? src[i + 1] : "";

    if (mode === CODE) {
      if (c === "/" && next === "/") {
        mode = LINE_COMMENT;
        writeBoth(i, c, false);
        i++;
        continue;
      }
      if (c === "/" && next === "*") {
        mode = BLOCK_COMMENT;
        writeBoth(i, c, false);
        i++;
        continue;
      }
      if (c === "'" || c === '"') {
        mode = c === "'" ? SINGLE : DOUBLE;
        writeSame(i, c);
        lastSig = c;
        word = "";
        lastWord = "";
        i++;
        continue;
      }
      if (c === "`") {
        // Opens a template literal, nested or not: push a frame remembering
        // to return to TEMPLATE_TEXT once this one closes.
        stack.push("template");
        mode = TEMPLATE_TEXT;
        writeSame(i, c);
        lastSig = "`";
        word = "";
        lastWord = "";
        i++;
        continue;
      }
      if (c === "/") {
        // Division or regex literal: decide from what came before.
        let startsRegex;
        if (lastSig === "") startsRegex = true;
        else if (
          ")]}".includes(lastSig) ||
          lastSig === '"' ||
          lastSig === "'" ||
          lastSig === "`"
        )
          startsRegex = false;
        else if (isIdentChar(lastSig))
          startsRegex = REGEX_CONTEXT_WORDS.has(lastWord);
        else startsRegex = true;

        if (startsRegex) {
          mode = REGEX;
          inCharClass = false;
          writeBoth(i, c, false);
          i++;
          continue;
        }
        // else: division, falls through to default char handling below
      }
      // Interpolation brace-depth tracking: only meaningful when the
      // innermost open frame is an interpolation (top of stack is a
      // number). A "{"/"}" with no open interpolation (empty stack, or the
      // top frame is a "template") is ordinary code punctuation.
      const top = stack.length > 0 ? stack[stack.length - 1] : undefined;
      if (c === "{" && typeof top === "number") {
        stack[stack.length - 1] = top + 1;
      } else if (c === "}" && typeof top === "number") {
        if (top === 0) {
          // The interpolation's own closer: pop it and resume the
          // enclosing template's literal text, not a nested object
          // literal's or block statement's closing brace.
          stack.pop();
          mode = TEMPLATE_TEXT;
          writeSame(i, c);
          lastSig = "}";
          word = "";
          lastWord = "";
          i++;
          continue;
        }
        stack[stack.length - 1] = top - 1;
      }
      writeSame(i, c);
      if (/\s/.test(c)) {
        // whitespace never changes lastSig/word
      } else if (isIdentChar(c)) {
        word += c;
        lastWord = word;
        lastSig = c;
      } else {
        word = "";
        lastSig = c;
      }
      i++;
      continue;
    }

    if (mode === LINE_COMMENT) {
      if (c === "\n") {
        mode = CODE;
        lastSig = "";
        word = "";
        lastWord = "";
        writeSame(i, "\n");
        i++;
        continue;
      }
      writeBoth(i, c, false);
      i++;
      continue;
    }

    if (mode === BLOCK_COMMENT) {
      if (c === "*" && next === "/") {
        writeBoth(i, c, false);
        writeBoth(i + 1, next, false);
        mode = CODE;
        lastSig = "";
        word = "";
        lastWord = "";
        i += 2;
        continue;
      }
      writeBoth(i, c, false);
      i++;
      continue;
    }

    if (mode === SINGLE || mode === DOUBLE) {
      const quote = mode === SINGLE ? "'" : '"';
      if (c === "\\" && i + 1 < n) {
        writeBoth(i, c, true);
        writeBoth(i + 1, next, true);
        i += 2;
        continue;
      }
      if (c === "\n") {
        // Unterminated string (invalid JS): bail to CODE rather than
        // swallow the rest of the file.
        mode = CODE;
        lastSig = "";
        word = "";
        lastWord = "";
        writeSame(i, "\n");
        i++;
        continue;
      }
      if (c === quote) {
        writeSame(i, c);
        mode = CODE;
        lastSig = quote;
        word = "";
        lastWord = "";
        i++;
        continue;
      }
      writeBoth(i, c, true);
      i++;
      continue;
    }

    if (mode === TEMPLATE_TEXT) {
      if (c === "\\" && i + 1 < n) {
        writeBoth(i, c, true);
        writeBoth(i + 1, next, true);
        i += 2;
        continue;
      }
      if (c === "`") {
        // Closes the template frame THIS text belongs to (the top of the
        // stack), never an outer one: nesting is what round 3 fixed.
        stack.pop();
        mode = CODE;
        writeSame(i, c);
        lastSig = "`";
        word = "";
        lastWord = "";
        i++;
        continue;
      }
      if (c === "$" && next === "{") {
        // Opens an interpolation: push a fresh depth-0 frame and resume
        // CODE mode, so everything inside is scanned as real code (a
        // string, a comment, a nested template, a regex literal, all
        // handled exactly as they would be at the top level).
        stack.push(0);
        mode = CODE;
        writeSame(i, c);
        writeSame(i + 1, next);
        lastSig = "{";
        word = "";
        lastWord = "";
        i += 2;
        continue;
      }
      writeBoth(i, c, true);
      i++;
      continue;
    }

    if (mode === REGEX) {
      if (c === "\\" && i + 1 < n) {
        writeBoth(i, c, false);
        writeBoth(i + 1, next, false);
        i += 2;
        continue;
      }
      if (c === "\n") {
        // Unterminated regex literal (invalid JS): bail to CODE.
        mode = CODE;
        lastSig = "";
        word = "";
        lastWord = "";
        writeSame(i, "\n");
        i++;
        continue;
      }
      if (c === "[") {
        inCharClass = true;
        writeBoth(i, c, false);
        i++;
        continue;
      }
      if (c === "]") {
        inCharClass = false;
        writeBoth(i, c, false);
        i++;
        continue;
      }
      if (c === "/" && !inCharClass) {
        writeBoth(i, c, false);
        mode = CODE;
        lastSig = "/";
        word = "";
        lastWord = "";
        i++;
        continue;
      }
      writeBoth(i, c, false);
      i++;
    }
  }

  return {
    codeOnly: codeOnly.join(""),
    commentsStripped: commentsStripped.join(""),
  };
}

// ---------------------------------------------------------------------
// Destructuring pattern / function parameter name extraction, used to
// widen the declaration scan (see header comment for exact scope).
// ---------------------------------------------------------------------

/** Split s on top-level occurrences of `sep` (ignoring one nested inside
 * ( [ { < ... > } ] ), returning {text, offset} pairs so callers can turn
 * a match position back into an absolute offset in the original source. */
function splitTopLevel(s, sep) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || c === ">") depth--;
    else if (c === sep && depth === 0) {
      parts.push({ text: s.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  parts.push({ text: s.slice(start), offset: start });
  return parts;
}

/** s starts with "{", "[" or "(": return its balanced inner content and
 * the index just past the matching close bracket. */
function bracketBody(s) {
  const open = s[0];
  const close = open === "{" ? "}" : open === "[" ? "]" : ")";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === open) depth++;
    else if (s[i] === close) {
      depth--;
      if (depth === 0) return { inner: s.slice(1, i), end: i + 1 };
    }
  }
  return { inner: s.slice(1), end: s.length }; // unbalanced: best effort
}

/** Declared local names inside a destructuring pattern's content (the text
 * between { } or [ ], from const/let/var or a destructured parameter).
 * `baseOffset` is this span's absolute start in the original source, so
 * every returned offset points at the real identifier there. A
 * colon-prefixed token ("key: local") is the KEY, excluded; its RHS is the
 * local binding, kept. A default value after "=" is looser: it is kept
 * too, since distinguishing it from a binding needs full expression
 * parsing, and the cost of that looseness is only an occasional inaccurate
 * "declares" label, never a prose false positive. */
function namesFromPattern(span, baseOffset) {
  const found = [];
  for (const m of span.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (/^\s*:/.test(span.slice(m.index + m[0].length))) continue;
    found.push({ name: m[0], offset: baseOffset + m.index });
  }
  return found;
}

/** Declared parameter names inside a function's parameter list content
 * (the text between the outer ( )). `baseOffset` is this span's absolute
 * start in the original source. A destructured parameter defers to
 * namesFromPattern; a plain parameter is only ever its leading identifier,
 * so a type annotation or default value is never mistaken for the name. */
function namesFromParams(span, baseOffset) {
  const found = [];
  for (const { text, offset } of splitTopLevel(span, ",")) {
    const s = text;
    let off = 0;
    while (off < s.length && /\s/.test(s[off])) off++;
    if (s.slice(off, off + 3) === "...") off += 3; // rest parameter marker
    while (off < s.length && /\s/.test(s[off])) off++;
    if (off >= s.length) continue;
    if (s[off] === "{" || s[off] === "[") {
      const { inner } = bracketBody(s.slice(off));
      for (const n of namesFromPattern(inner, baseOffset + offset + off + 1))
        found.push(n);
    } else {
      const m = s.slice(off).match(/^[A-Za-z_$][\w$]*/);
      if (m) found.push({ name: m[0], offset: baseOffset + offset + off });
    }
  }
  return found;
}

// ---------------------------------------------------------------------
// Self-checks. Confirm the two failure modes that have each shipped once
// cannot recur, before the real scan is trusted. If either fails, the
// scanner itself is broken: stop and fix it rather than trusting anything
// else below.
// ---------------------------------------------------------------------

// Case 1: a string containing a block-comment opener must not swallow real
// code after it (config/hmrc-boxes.test.ts:644's live reproducer).
{
  const fixture = 'const marker = "/**"; const colourBad = 1;';
  const { codeOnly } = scan(fixture);
  if (!/colourBad/.test(codeOnly)) {
    console.error(
      "check:american-identifiers self-check FAILED (case 1): a string " +
        'containing "/*" swallowed real code after it. The scanner is ' +
        "broken; fix it before trusting this guard's output.",
    );
    process.exit(1);
  }
}

// Case 2: a template literal nested inside another template's
// interpolation must not desync the scanner's state
// (lib/whatsapp/templates.ts's live reproducer: a Basic-auth header built
// from a template nested inside another template's interpolation). The
// probe checks the INNER template's own literal ":" separator, not just
// whether code survives to the end: a flat, non-nesting-aware scanner can
// still recover correct state by end-of-input purely by the coincidence of
// an even backtick count, while silently corrupting everything in between
// (exactly what shipped: real code masked to spaces, and separately, a
// separator masked to spaces inside what should have been an intact
// string). So this checks that the ":" is masked (it is opaque template
// text, not code) AND that code after the whole expression still parses.
{
  const fixture =
    // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text the scanner parses, not a mistake
    "const h = `Basic ${btoa(`${accountSid}:${authToken}`)}`; const colourBad = 1;";
  const { codeOnly } = scan(fixture);
  if (codeOnly.includes(":") || !/colourBad/.test(codeOnly)) {
    console.error(
      "check:american-identifiers self-check FAILED (case 2): a template " +
        "literal nested inside another template's interpolation desynced " +
        "the scanner's state. The scanner is broken; fix it before " +
        "trusting this guard's output.",
    );
    process.exit(1);
  }
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (EXTS.some((e) => entry.endsWith(e))) yield full;
  }
}

const failures = [];
const files = [...ROOTS.flatMap((r) => [...walk(r)]), ...EXTRA];

for (const file of files) {
  const rel = relative(process.cwd(), file);

  // 1. The path itself.
  if (BRITISH_RE.test(rel) && !ALLOW.some((a) => rel.includes(a))) {
    failures.push(`${rel}:0  filename`);
  }

  const raw = readFileSync(file, "utf8");
  const { codeOnly: code, commentsStripped } = scan(raw);

  // 2. Import paths and Supabase table references. A `.from("table")` call
  // is labelled distinctly from a real import (see header comment). A
  // whitespace-containing capture is rejected: neither a module specifier
  // nor a table name ever contains a space, but British prose usually does
  // (this is the guard against a JSX text node matching the same regex,
  // since JSX text is not stripped).
  for (const m of commentsStripped.matchAll(
    /(?:from|import)\s*\(?\s*["']([^"']+)["']/g,
  )) {
    if (/\s/.test(m[1])) continue;
    if (BRITISH_RE.test(m[1]) && !ALLOW.some((a) => m[1].includes(a))) {
      const line = commentsStripped.slice(0, m.index).split("\n").length;
      const isTableCall = commentsStripped
        .slice(0, m.index)
        .trimEnd()
        .endsWith(".");
      const label = isTableCall ? "table" : "import";
      failures.push(`${rel}:${line}  ${label} ${m[1]}`);
    }
  }

  // 3. Simple keyword-prefixed declarations.
  for (const m of code.matchAll(
    /\b(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    if (BRITISH_RE.test(m[1]) && !ALLOW.some((a) => m[1].includes(a))) {
      const line = code.slice(0, m.index).split("\n").length;
      failures.push(`${rel}:${line}  declares ${m[1]}`);
    }
  }

  // 4. Destructuring patterns after const/let/var.
  for (const m of code.matchAll(/\b(?:const|let|var)\s*([{[])/g)) {
    const openIdx = m.index + m[0].length - 1;
    const { inner } = bracketBody(code.slice(openIdx));
    for (const { name, offset } of namesFromPattern(inner, openIdx + 1)) {
      if (BRITISH_RE.test(name) && !ALLOW.some((a) => name.includes(a))) {
        const line = code.slice(0, offset).split("\n").length;
        failures.push(`${rel}:${line}  declares ${name}`);
      }
    }
  }

  // 5. A `function` keyword's parameter list.
  for (const m of code.matchAll(/\bfunction\b/g)) {
    const parenIdx = code.indexOf("(", m.index);
    if (parenIdx === -1) continue;
    const { inner } = bracketBody(code.slice(parenIdx));
    for (const { name, offset } of namesFromParams(inner, parenIdx + 1)) {
      if (BRITISH_RE.test(name) && !ALLOW.some((a) => name.includes(a))) {
        const line = code.slice(0, offset).split("\n").length;
        failures.push(`${rel}:${line}  declares ${name}`);
      }
    }
  }
}

if (failures.length > 0) {
  console.error(
    `check:american-identifiers found ${failures.length} British name(s).\n` +
      "Prose stays British; names do not. See CLAUDE.md, Naming.\n",
  );
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log(`check:american-identifiers: clean (${files.length} files).`);
