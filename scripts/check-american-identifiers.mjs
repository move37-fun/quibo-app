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
 * COMMENTS are stripped by a single-pass scanner (see scan() below) before
 * either check runs, because two independent regex passes cannot strip
 * comments and strings correctly in either order: strip comments first and
 * a STRING containing "/*" opens a fake comment that silently swallows
 * everything up to the next real closer, anywhere later in the file (this
 * happened for real: config/hmrc-boxes.test.ts:644 has
 * `before.lastIndexOf("/**")`, and it hid a stretch of code from an
 * earlier two-pass version of this guard); strip strings first and a
 * REGEX LITERAL containing an apostrophe (`/it's/`) or a comment
 * containing a quote gets misread as opening a string. scan() tracks line
 * comments, block comments, single- and double-quoted strings, template
 * literals and regex literals in one left-to-right pass, so a delimiter
 * that only looks like a boundary because it sits inside another literal
 * can never be misread. It emits two views, always the same length as the
 * input with newlines preserved, so a reported line number is always the
 * real source line:
 *   - codeOnly: comments AND string/template/regex CONTENTS blanked. Used
 *     for the declaration scan, which only cares about keywords and names.
 *   - commentsStripped: comments blanked, string/template contents kept
 *     intact (regex contents blanked too: a path or table name never
 *     lives in a regex literal). Used for the from/import/table scan.
 *
 * JSX TEXT IS NOT STRIPPED (a previous version of this comment claimed it
 * was; that was false). A JSX text node like `read from 'the previous tax
 * year'` matches the from/import regex exactly the way a comment would, so
 * the from/import/table scan additionally rejects any captured value that
 * contains whitespace: a module specifier or a Supabase table name never
 * contains a space, and a British prose phrase almost always does. That
 * closes the realistic risk without needing a JSX parser.
 *
 * The from/import scan also catches Supabase `.from("table_name")` calls,
 * not just ES import statements. That is deliberate: a database table name
 * is code under this rule too, so `categorise_proposals` and
 * `return_authorisations` are meant to fail here until they are renamed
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
 * declarations, destructuring patterns, function parameters, import
 * paths, Supabase table references or filenames. IT DOES NOT PROVE: the
 * absence of British object-literal properties or class members (both
 * deliberately out of scope: without JSX-aware parsing, extending to
 * those invites prose false positives, which is worse than a gap), nor
 * arrow-function parameter lists (no keyword anchors them), nor names
 * inside a `${...}` template-literal interpolation (template contents are
 * treated as opaque text, the same limitation the single-quote/
 * double-quote strings have never had to solve because they cannot
 * contain one).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["app", "components", "config", "lib", "emails", "scripts"];
const EXTRA = ["middleware.ts"];
const EXTS = [".ts", ".tsx", ".mts", ".mjs"];

// British forms that are wrong in a NAME. Chosen to avoid false positives:
// "analysis" is correct in both, so only the verb "analyse" is listed, and
// "enrolled"/"fulfilled" are correct in both, so neither stem appears.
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
const ALLOW = ["organizeImports", "unoptimized", "authorization-code"];

// ---------------------------------------------------------------------
// Single-pass scanner. See the header comment for why this replaced two
// independent regex passes.
// ---------------------------------------------------------------------

const NORMAL = 0,
  LINE_COMMENT = 1,
  BLOCK_COMMENT = 2,
  SINGLE = 3,
  DOUBLE = 4,
  TEMPLATE = 5,
  REGEX = 6;

// Keywords after which a "/" is a regex literal, not division. Determined
// by the last significant token seen in NORMAL state; anything not in this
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
 * for what each view is for.
 */
function scan(src) {
  const n = src.length;
  const codeOnly = new Array(n);
  const commentsStripped = new Array(n);

  let state = NORMAL;
  let lastSig = ""; // last significant (non-whitespace) char seen in NORMAL state
  let word = ""; // current run of identifier characters in NORMAL state
  let lastWord = ""; // most recently completed identifier/keyword
  let inCharClass = false; // only meaningful while state === REGEX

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

    if (state === NORMAL) {
      if (c === "/" && next === "/") {
        state = LINE_COMMENT;
        writeBoth(i, c, false);
        i++;
        continue;
      }
      if (c === "/" && next === "*") {
        state = BLOCK_COMMENT;
        writeBoth(i, c, false);
        i++;
        continue;
      }
      if (c === "'" || c === '"' || c === "`") {
        state = c === "'" ? SINGLE : c === '"' ? DOUBLE : TEMPLATE;
        writeSame(i, c);
        lastSig = c;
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
          state = REGEX;
          inCharClass = false;
          writeBoth(i, c, false);
          i++;
          continue;
        }
        // else: division, falls through to default char handling below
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

    if (state === LINE_COMMENT) {
      if (c === "\n") {
        state = NORMAL;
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

    if (state === BLOCK_COMMENT) {
      if (c === "*" && next === "/") {
        writeBoth(i, c, false);
        writeBoth(i + 1, next, false);
        state = NORMAL;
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

    if (state === SINGLE || state === DOUBLE) {
      const quote = state === SINGLE ? "'" : '"';
      if (c === "\\" && i + 1 < n) {
        writeBoth(i, c, true);
        writeBoth(i + 1, next, true);
        i += 2;
        continue;
      }
      if (c === "\n") {
        // Unterminated string (invalid JS): bail to NORMAL rather than
        // swallow the rest of the file.
        state = NORMAL;
        lastSig = "";
        word = "";
        lastWord = "";
        writeSame(i, "\n");
        i++;
        continue;
      }
      if (c === quote) {
        writeSame(i, c);
        state = NORMAL;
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

    if (state === TEMPLATE) {
      if (c === "\\" && i + 1 < n) {
        writeBoth(i, c, true);
        writeBoth(i + 1, next, true);
        i += 2;
        continue;
      }
      if (c === "`") {
        writeSame(i, c);
        state = NORMAL;
        lastSig = "`";
        word = "";
        lastWord = "";
        i++;
        continue;
      }
      writeBoth(i, c, true);
      i++;
      continue;
    }

    if (state === REGEX) {
      if (c === "\\" && i + 1 < n) {
        writeBoth(i, c, false);
        writeBoth(i + 1, next, false);
        i += 2;
        continue;
      }
      if (c === "\n") {
        // Unterminated regex literal (invalid JS): bail to NORMAL.
        state = NORMAL;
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
        state = NORMAL;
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
// Self-check. Confirms the exact failure mode that shipped once (a string
// containing "/*" swallowing real code after it) cannot recur, before the
// real scan is trusted. If this fails, the scanner itself is broken: stop
// and fix it rather than trusting anything else below.
// ---------------------------------------------------------------------
{
  const fixture = 'const marker = "/**"; const colourBad = 1;';
  const { codeOnly: selfCheck } = scan(fixture);
  if (!/colourBad/.test(selfCheck)) {
    console.error(
      "check:american-identifiers self-check FAILED: a string containing " +
        '"/*" swallowed real code after it. The scanner is broken; fix it ' +
        "before trusting this guard's output.",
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
