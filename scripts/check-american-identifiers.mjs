#!/usr/bin/env node
/**
 * Fails if a British-spelled name appears in code we own.
 *
 * Scope is deliberately narrow, and mirrors check-no-em-dash.mjs: this reads
 * DECLARATIONS, IMPORT PATHS and FILENAMES only. Comments, JSX text and string
 * literals are stripped first, because this repo's prose is British on purpose
 * and only names are American. `admin_audit_log.action` values survive for the
 * same reason: they are string literals, and that vocabulary is frozen.
 *
 * The `from`/`import` scan also catches Supabase `.from("table_name")` calls,
 * not just ES import statements. That is deliberate: a database table name is
 * code under this rule too, so `categorise_proposals` and
 * `return_authorisations` are meant to fail here until they are renamed.
 * Findings from a `.from(...)` call are labelled `table`, not `import`, so
 * grepping the reported file:line finds what the label says it will.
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
  "normalis", "categoris", "organis", "initialis", "serialis", "authoris",
  "sanitis", "summaris", "recognis", "analyse", "colour", "behaviour",
  "favour", "licence", "centre", "defence", "programme", "cancelled",
  "cancelling", "labelled", "labelling", "modelling", "travelling",
];
const BRITISH_RE = new RegExp(BRITISH.join("|"), "i");

// Names we do not own. Substring match against the offending name.
// Task 6 appends two temporary shim paths here once it lands.
const ALLOW = ["organizeImports", "unoptimized", "authorization-code"];

/** Remove block comments and line comments only, keeping string content intact. */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

/** Remove block comments, line comments and string/template literals. */
function stripNonCode(src) {
  return stripComments(src)
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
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

  // 2. Import paths, read from the source with COMMENTS stripped (but strings
  // kept intact, since the path itself lives in a string). Scanning raw source
  // here is wrong: a `from` or `import` inside prose, followed anywhere later
  // by a stray quote or apostrophe, greedily captures the comment text between
  // them as a fake "import path" and can trip BRITISH_RE on a British word in
  // that prose (e.g. "authorising" in a JSDoc block whose next line happened
  // to open with a quote). Confirmed by a false positive in
  // components/dashboard/StatementOpener.tsx before this fix.
  const noComments = stripComments(raw);
  for (const m of noComments.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
    if (BRITISH_RE.test(m[1]) && !ALLOW.some((a) => m[1].includes(a))) {
      const line = noComments.slice(0, m.index).split("\n").length;
      // A `.from("table")` Supabase call is a dot immediately before the
      // matched keyword; a real ES import never is. This only affects the
      // LABEL, not which matches are found.
      const isTableCall = noComments.slice(0, m.index).trimEnd().endsWith(".");
      const label = isTableCall ? "table" : "import";
      failures.push(`${rel}:${line}  ${label} ${m[1]}`);
    }
  }

  // 3. Declarations, read from code with comments and strings stripped.
  const code = stripNonCode(raw);
  const decl =
    /\b(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (const m of code.matchAll(decl)) {
    if (BRITISH_RE.test(m[1]) && !ALLOW.some((a) => m[1].includes(a))) {
      const line = code.slice(0, m.index).split("\n").length;
      failures.push(`${rel}:${line}  declares ${m[1]}`);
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
