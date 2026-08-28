---
paths:
  - "app/privacy/**"
  - "config/subprocessors.ts"
  - "test/subprocessors-gate.test.ts"
---

# Privacy policy and sub-processors

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

The privacy page is the one surface a data subject relies on, so it must be accurate
in **both** directions: claiming sharing that is not happening is a false statement,
and omitting sharing that is happening is a compliance gap. Nothing fails when it is
wrong — the copy renders and every test passes.

[test/subprocessors-gate.test.ts](../../test/subprocessors-gate.test.ts) is what forces
a `planned` vendor to `active` once a transport actually lands.

## Traps

- **Naming a built-but-dark vendor as a current recipient in [app/privacy/page.tsx](app/privacy/page.tsx)** — the old role-based list named "our payment processor" and "our FCA-regulated Open Banking provider" as recipients while `BILLING_ENABLED` and `BANK_FEED_ENABLED` were both false and neither flow was mounted, so the policy claimed sharing that wasn't happening. Doing the same for Anthropic is worse, not better: it tells a subbie their bank statements go to a US AI vendor when `lib/statement-parse/` transmits nothing. Wrong in the reassuring direction is a compliance gap; wrong in the alarming direction is still a false statement on the one page a data subject relies on, and **nothing fails** — the copy renders, every test passes. Add the vendor to [config/subprocessors.ts](config/subprocessors.ts) as `planned`, and let [test/subprocessors-gate.test.ts](test/subprocessors-gate.test.ts) force it to `active` when a transport actually lands.

- **Hunting for a signed Anthropic DPA** — there isn't one to chase, and looking for a signature flow reads like a blocker that doesn't exist. The DPA (eff. 24 Feb 2025) is incorporated **by reference** into the Commercial Terms (eff. 17 Jun 2025), and already carries both the EU SCCs and the UK IDTA (ICO template v B.1.0), so accepting the Commercial Terms is what puts it in place. What *does* need doing is evidencing it and watching the sub-processor list against the 15-day objection window in DPA §C.1/§C.3. ⚠️ **This used to say the list has "no subscription mechanism, so it's a manual recurring check" — both halves are now wrong** (verified in a browser, 26 Aug 2026). The Trust Center **does** offer subscribe-to-updates, and the check is **not manual**: `npm run check:subprocessors` renders the paginated list and diffs it against the committed baseline in [docs/evidence/anthropic-subprocessors.json](docs/evidence/anthropic-subprocessors.json), run monthly by [.github/workflows/subprocessor-check.yml](.github/workflows/subprocessor-check.yml). ⚠️ But do **not** downgrade the diff to a backstop on the strength of the subscription: none of the Updates entries visible on 26 Aug 2026 concerned a sub-processor change, so that feed may never fire on the event we care about. See [docs/anthropic-dpa.md](docs/anthropic-dpa.md).
