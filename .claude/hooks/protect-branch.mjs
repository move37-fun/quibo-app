#!/usr/bin/env node
// PreToolUse(Bash) hook: block `git commit` / `git push` while the TARGETED
// repository's HEAD is on a protected branch (develop or main). Those branches are
// integration-only and change ONLY via squash-merged PRs — a direct commit/push
// violates the repo's branching rule. On a match we emit a PreToolUse "deny"
// (exit 0 + JSON) telling Claude to cut a feature branch first. Anything we can't
// confidently evaluate (parse error, non-git command, not a git repo) produces no
// output and the call proceeds — fail open, never block unrelated commands.
//
// Two things this deliberately gets right, because both misfired in practice:
//
//   1. It resolves the branch of the repo the command ACTUALLY TARGETS — honouring
//      `git -C <path>` and a preceding `cd <path>` — rather than always reading the
//      session's project directory. Reading the session directory denied every
//      commit to every OTHER repository whenever this one happened to sit on
//      develop, which is exactly the "unrelated command" the note above promises
//      not to block. The fallback is still the session directory, so the common
//      case (`git commit` run here, with no -C) is protected as before.
//   2. It ignores heredoc BODIES. Segments are split on newlines, so a document
//      being written with `cat > file <<'EOF' … EOF` whose text merely quotes a
//      commit command used to match and be denied — blocking a file write, not a
//      commit. Bodies are stripped before matching.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const PROTECTED = new Set(["develop", "main"]);

function readStdin() {
  return new Promise((done) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => done(data));
    process.stdin.on("error", () => done(data));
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

// Remove heredoc bodies so their text is never mistaken for a command. A body is
// everything after the opening line up to and including the terminator line. One
// line may open several heredocs, and they close in order.
//
// `<<<` (herestring) and `$((1 << 2))` (left shift) do not match: the delimiter
// pattern requires an identifier start, and neither `<` nor a digit is one.
export function stripHeredocBodies(command) {
  const lines = command.split("\n");
  const kept = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    kept.push(line);
    i++;
    const delimiters = [
      ...line.matchAll(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g),
    ].map((m) => m[2]);
    for (const delimiter of delimiters) {
      // An unterminated heredoc consumes the rest, which is the safe direction:
      // such a command cannot run anyway.
      while (i < lines.length && lines[i].trim() !== delimiter) i++;
      if (i < lines.length) i++; // drop the terminator line itself
    }
  }
  return kept.join("\n");
}

// Does one shell segment invoke `git commit` or `git push`? Tokenize, drop a
// leading `rtk`/`npx`, require `git`, skip global options (consuming the arg of
// -C/-c), then test the subcommand. This ignores e.g. `git log --grep=commit`
// (subcommand is `log`, not `commit`). Returns the `-C` path when one is present,
// so the caller can resolve which repository is being written to.
export function inspectSegment(segment) {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && (tokens[i] === "rtk" || tokens[i] === "npx")) i++;
  if (tokens[i] !== "git") return { matches: false };
  i++;
  let dashC;
  while (i < tokens.length && tokens[i].startsWith("-")) {
    const flag = tokens[i];
    i++;
    if (flag === "-C" || flag === "-c") {
      if (flag === "-C") dashC = tokens[i];
      i++; // these take a separate argument
    }
  }
  const subcommand = tokens[i];
  return {
    matches: subcommand === "commit" || subcommand === "push",
    dashC,
  };
}

// `cd <path>` earlier in the same command changes where a later `git commit` runs.
export function cdTargetIn(segment) {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  if (tokens[0] !== "cd" || tokens.length < 2) return undefined;
  return tokens[1];
}

// Expand a leading `~` and resolve relative paths against the session directory.
// The hook sees the raw command string, so `~` has not been expanded for us.
export function resolvePath(target, baseCwd) {
  if (!target) return baseCwd;
  let path = target.replace(/^['"]|['"]$/g, "");
  if (path === "~") path = homedir();
  else if (path.startsWith("~/")) path = resolve(homedir(), path.slice(2));
  return isAbsolute(path) ? path : resolve(baseCwd, path);
}

function currentBranch(cwd) {
  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

// Which repositories would this command write to? One entry per matching segment,
// resolved from `-C` if given, else the most recent `cd`, else the session cwd.
export function targetsFor(command, baseCwd) {
  const segments = stripHeredocBodies(command).split(/&&|\|\||;|\||\n/);
  const targets = [];
  let pendingCd;
  for (const segment of segments) {
    const cd = cdTargetIn(segment);
    if (cd) pendingCd = cd;
    const { matches, dashC } = inspectSegment(segment);
    if (matches) targets.push(resolvePath(dashC ?? pendingCd, baseCwd));
  }
  return targets;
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

  const baseCwd =
    payload?.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const targets = targetsFor(command, baseCwd);
  if (targets.length === 0) return;

  for (const target of targets) {
    let branch;
    try {
      branch = currentBranch(target);
    } catch {
      continue; // not a git repo / git unavailable -> fail open for this target
    }
    if (!PROTECTED.has(branch)) continue;

    deny(
      `⛔ Blocked: "${target}" is on the protected branch "${branch}". Per CLAUDE.md, ` +
        `develop and main are integration-only and change only via squash-merged PRs — ` +
        `never a direct commit or push. Cut a branch first: ` +
        `git switch -c feature/<name> (or fix/…, chore/…), then commit and open a PR into develop.`,
    );
    return;
  }
}

// Only run when executed directly, so the test file can import the helpers.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
