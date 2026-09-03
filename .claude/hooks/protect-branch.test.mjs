#!/usr/bin/env node
// Tests for the protect-branch PreToolUse hook.
//
// Run: node .claude/hooks/protect-branch.test.mjs
//
// Deliberately standalone rather than a Vitest suite: `vitest.config.ts` matches
// only `**/*.test.{ts,tsx}`, and this file is `.mjs` because the hook it tests is.
// It builds throwaway git repositories under the OS temp directory, so it never
// reads or writes the real checkout.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  cdTargetIn,
  inspectSegment,
  resolvePath,
  stripHeredocBodies,
  targetsFor,
} from "./protect-branch.mjs";

const HOOK = fileURLToPath(new URL("./protect-branch.mjs", import.meta.url));

let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed++;
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}

// --- a throwaway repo on a chosen branch ------------------------------------

function makeRepo(branch) {
  const dir = mkdtempSync(join(tmpdir(), "protect-branch-"));
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", branch);
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("commit", "-q", "--allow-empty", "-m", "seed");
  return dir;
}

// Run the hook as the harness does and return its parsed decision, or null when
// it stayed silent (which means "allow").
function runHook(command, cwd) {
  const out = execFileSync("node", [HOOK], {
    input: JSON.stringify({ cwd, tool_input: { command } }),
    encoding: "utf8",
  });
  if (!out.trim()) return null;
  return JSON.parse(out).hookSpecificOutput.permissionDecision;
}

const onDevelop = makeRepo("develop");
const onFeature = makeRepo("feature/x");
const onMain = makeRepo("main");

try {
  // --- unit: heredoc bodies are not commands --------------------------------

  const doc = [
    "cat > plan.md <<'EOF'",
    "Run this to finish:",
    'git -C ~/.claude commit -m "feat: thing"',
    "EOF",
  ].join("\n");
  check(
    "heredoc body is stripped",
    !stripHeredocBodies(doc).includes("git -C ~/.claude commit"),
  );
  check(
    "heredoc opening line is kept",
    stripHeredocBodies(doc).includes("cat > plan.md"),
  );

  const after = ["cat > f <<'EOF'", "body", "EOF", "git commit -m x"].join("\n");
  check(
    "a real command AFTER a heredoc survives",
    stripHeredocBodies(after).includes("git commit -m x"),
  );

  check(
    "herestring is not treated as a heredoc",
    stripHeredocBodies("cmd <<< 'git commit'\ngit push").includes("git push"),
  );
  check(
    "left shift is not treated as a heredoc",
    stripHeredocBodies("echo $((1 << 2))\ngit push").includes("git push"),
  );

  // --- unit: segment inspection ---------------------------------------------

  eq("plain commit matches", inspectSegment("git commit -m x").matches, true);
  eq("push matches", inspectSegment("git push").matches, true);
  eq("rtk prefix is skipped", inspectSegment("rtk git push").matches, true);
  eq("log --grep=commit does not match", inspectSegment("git log --grep=commit").matches, false);
  eq("status does not match", inspectSegment("git status").matches, false);
  eq("non-git does not match", inspectSegment("echo git commit").matches, false);
  eq("-C path is captured", inspectSegment("git -C /tmp/x commit -m y").dashC, "/tmp/x");
  eq(
    "-c config does not swallow the subcommand",
    inspectSegment("git -c user.name=Z commit -m y").matches,
    true,
  );

  eq("cd target is read", cdTargetIn("cd /tmp/foo"), "/tmp/foo");
  eq("non-cd yields nothing", cdTargetIn("git commit"), undefined);

  // --- unit: path resolution -------------------------------------------------

  eq("absolute path passes through", resolvePath("/tmp/a", "/base"), "/tmp/a");
  eq("relative path resolves against cwd", resolvePath("sub", "/base"), "/base/sub");
  eq("missing target falls back to cwd", resolvePath(undefined, "/base"), "/base");
  check("tilde expands", !resolvePath("~/x", "/base").startsWith("~"));

  // --- unit: which repos a command targets ----------------------------------

  eq(
    "-C wins over the session cwd",
    targetsFor("git -C /tmp/other commit -m x", "/base"),
    ["/tmp/other"],
  );
  eq(
    "cd earlier in the command is honoured",
    targetsFor("cd /tmp/other && git commit -m x", "/base"),
    ["/tmp/other"],
  );
  eq(
    "no -C and no cd falls back to the session cwd",
    targetsFor("git add . && git commit -m x", "/base"),
    ["/base"],
  );
  eq("a non-writing command targets nothing", targetsFor("git status", "/base"), []);

  // --- integration: the decisions that actually matter ----------------------

  eq(
    "DENIES a commit in this repo while on develop",
    runHook("git commit -m x", onDevelop),
    "deny",
  );
  eq(
    "DENIES a push in this repo while on main",
    runHook("git push", onMain),
    "deny",
  );
  eq(
    "ALLOWS a commit while on a feature branch",
    runHook("git commit -m x", onFeature),
    null,
  );
  eq(
    "ALLOWS a non-writing git command on develop",
    runHook("git status", onDevelop),
    null,
  );

  // The regression this fix exists for: committing to a DIFFERENT repository,
  // which happens to be on a feature branch, from a session sitting on develop.
  eq(
    "ALLOWS committing to another repo on a feature branch (was denied)",
    runHook(`git -C ${onFeature} commit -m x`, onDevelop),
    null,
  );
  eq(
    "ALLOWS it via cd too (was denied)",
    runHook(`cd ${onFeature} && git commit -m x`, onDevelop),
    null,
  );
  // ...while still protecting the other repo when IT is the one on develop.
  eq(
    "still DENIES committing to another repo that is on develop",
    runHook(`git -C ${onDevelop} commit -m x`, onFeature),
    "deny",
  );

  // The second regression: writing a document whose text quotes a commit command.
  eq(
    "ALLOWS a heredoc whose body quotes a commit command (was denied)",
    runHook(doc, onDevelop),
    null,
  );
  // ...but a real commit after that heredoc is still caught.
  eq(
    "still DENIES a real commit following a heredoc",
    runHook(after, onDevelop),
    "deny",
  );

  // Fail-open: a target that is not a git repository must not block the call.
  eq(
    "ALLOWS when the target is not a git repo",
    runHook(`git -C ${join(tmpdir(), "definitely-not-a-repo")} commit -m x`, onFeature),
    null,
  );
} finally {
  for (const dir of [onDevelop, onFeature, onMain]) {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (failures.length) {
  console.error(`FAILED ${failures.length} of ${passed + failures.length}:`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`ok — ${passed} assertions passed`);
