#!/usr/bin/env node
// PreToolUse(Bash) hook: block `git commit` / `git push` while HEAD is on a
// protected branch (develop or main). Those branches are integration-only and
// change ONLY via squash-merged PRs — a direct commit/push violates the repo's
// branching rule. On a match we emit a PreToolUse "deny" (exit 0 + JSON) telling
// Claude to cut a feature branch first. Anything we can't confidently evaluate
// (parse error, non-git command, not a git repo) produces no output and the call
// proceeds — fail open, never block unrelated commands.
import { execFileSync } from "node:child_process";

const PROTECTED = new Set(["develop", "main"]);

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
  });
}

function deny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    }),
  );
}

// Does one shell segment invoke `git commit` or `git push`? Tokenize, drop a
// leading `rtk`/`npx`, require `git`, skip global options (consuming the arg of
// -C/-c), then test the subcommand. This ignores e.g. `git log --grep=commit`
// (subcommand is `log`, not `commit`).
function isGitCommitOrPush(segment) {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && (tokens[i] === "rtk" || tokens[i] === "npx")) i++;
  if (tokens[i] !== "git") return false;
  i++;
  while (i < tokens.length && tokens[i].startsWith("-")) {
    const flag = tokens[i];
    i++;
    if (flag === "-C" || flag === "-c") i++; // these take a separate argument
  }
  return tokens[i] === "commit" || tokens[i] === "push";
}

function currentBranch(cwd) {
  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

async function main() {
  const raw = await readStdin();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return; // malformed input -> fail open
  }

  const command = payload?.tool_input?.command;
  if (typeof command !== "string" || command.length === 0) return;

  // Split into segments so `git add … && git commit …` is caught. `||` is listed
  // before `|` in the alternation so it wins at a `||`.
  const segments = command.split(/&&|\|\||;|\||\n/);
  if (!segments.some(isGitCommitOrPush)) return;

  let branch;
  try {
    branch = currentBranch(payload?.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  } catch {
    return; // not a git repo / git unavailable -> fail open
  }
  if (!PROTECTED.has(branch)) return;

  deny(
    `⛔ Blocked: you're on the protected branch "${branch}". Per CLAUDE.md, ` +
      `develop and main are integration-only and change only via squash-merged PRs — ` +
      `never a direct commit or push. Cut a branch first: ` +
      `git switch -c feature/<name> (or fix/…, chore/…), then commit and open a PR into develop.`,
  );
}

main();
