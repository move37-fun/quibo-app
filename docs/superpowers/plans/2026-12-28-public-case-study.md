# Quibo Public Case Study Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish the audited original Quibo repository as a read-only portfolio case study.

**Architecture:** Keep `develop` as the portfolio publication branch and preserve the original history where safe. Complete the private publication audit and freeze automation before the final closure PR, then close outstanding work and publish/archive only after verification.

**Tech Stack:** Git, GitHub CLI/API, Markdown, Next.js/TypeScript (historical application).

**Spec:** `docs/superpowers/specs/2026-12-28-public-case-study-design.md`

## Global Constraints

- Retain Move37's proprietary licence statement and required third-party notices.
- Respect the existing squash-merge PR workflow and British English prose.
- Do not access customer records, run paid AI processing, send messages, deploy, initiate charges, or delete live infrastructure.
- Keep detailed audit findings private; avoid outputting secrets or personal data.
- Historical remediation requiring destructive or externally consequential actions needs specific approval before proceeding.

## Review Focus

- Closed PRs, branches, tags, comments, attachments and CI artifacts can remain publicly accessible; inventory and assess them before changing visibility.
- Secret scanning cannot establish privacy of arbitrary images/PDFs; check provenance and inspect the relevant visual material separately.
- A documentation merge can trigger staging deployment and automated PRs; verify those workflows are disabled before any merge.
- A final PR needs the required verification checks; retain local-only CI until the merge is complete.
- Public visibility and archival are separate GitHub states; verify both and zero open PRs/issues after the transition.

### Task 1: Freeze and inventory

**Files:** `.github/dependabot.yml`, `.github/workflows/*.yml` (review); GitHub repository settings.

- [x] Confirm repository identity, admin access, current visibility, default branch, branch protections, open PRs/issues, workflow states, and automation settings.
- [ ] Disable Dependabot dependency PR production, deployment, scheduled sub-processor check and AI corpus workflows. Keep CI available for the final PR. Verify disabled states and check active runs and other PR producers.
- [x] Review the two human-authored PRs against the final application snapshot. Close superseded or unfinished changes and routine dependency PRs. Verify the only remaining PR, if any, is the closure PR.

### Task 2: Publication audit

**Files:** All tracked files and Git refs; private findings outside the repository; GitHub metadata and artifacts.

- [x] Inventory all remote refs and reachable history, tracked and previously tracked file paths, sensitive document types, configuration, integration docs, and third-party material. Scan current and historical text for credential patterns with redacted results.
- [ ] Review customer/person data risks, test fixture provenance, HMRC captures and screenshot assets. Review GitHub PR/issue text and attachments, releases/wiki, workflow logs/artifacts and other visible surfaces, recording coverage and unresolved categories privately.
- [ ] Classify and remove unsuitable current-tree content where in scope. Identify any history/hosted-artifact remediation or rights decision requiring explicit approval. Retain private visibility if material remains unresolved.

### Task 3: Case-study README

**Files:** modify `README.md`; add reviewed portfolio screenshot assets under `docs/case-study/` only if available and safe; preserve `THIRD-PARTY-NOTICES.md`.

- [x] Review the existing public-case-study materials, current product code, architecture, key trade-offs and documented feature history. Establish which historical claims are supported.
- [x] Replace the stale README with a self-contained portfolio case study: opening, customer problem, product journey, architecture diagram, AI and rules pipeline, calculation, security, testing, trade-offs, project status, licence, and source navigation. Use synthetic/anonymised reviewed images only and no live service calls.
- [x] Validate link targets, Markdown and diagram syntax, screenshot provenance, claims, and changed-file diff. Run repository lint, tests, typecheck and build before any commit/PR.
- [ ] Commit approved spec and plan by path and case study changes on a closure branch, push, and open the final PR to `develop`. Verify required CI and squash-merge if green. No deployment or production release.

### Task 4: Close and publish

**Files:** GitHub repository metadata and settings.

- [ ] Update the repository description, remove obsolete homepage link, close all remaining issues with the appropriate reason, and verify no open PRs/issues. Disable remaining Actions and PR-producing integrations.
- [ ] Confirm all audit categories are cleared, all necessary remediation authorised and complete, and the final public-facing README is correct. If unresolved, keep private and report the blocker.
- [ ] Change the original repository visibility to public, archive, and verify both states, default branch, description, no open PRs/issues, and disabled automation. Report the public link and final status, or the exact remaining publication blocker.
