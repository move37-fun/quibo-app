# Quibo public case study

## Intent

Quibo has closed. Publish the original repository as an archived engineering
case study for a portfolio, with a README that explains the product and its
technical decisions to hiring managers and engineers. Preserve the development
history where it is suitable for public disclosure.

## Approaches

- **Original repository, audited and archived (selected).** Retains the code,
  commit history and contribution record. Requires a retrospective review of
  every category of material that will become public.
- **Curated public snapshot.** Retains a private original and publishes only
  selected code and documentation. Simpler to control disclosure, but loses
  the original repository's public history. Revisit only if the original
  cannot be made suitable for publication.

## Deliverables

- Replace the outdated README with a portfolio-oriented case study covering
  the original problem, customer and staff journeys, system architecture,
  document extraction and reconciliation, deterministic tax calculation,
  security and privacy, engineering trade-offs, testing, and lessons. Describe
  the shutdown and historical feature status accurately. Include a concise
  stack and repository navigation section.
- Use the existing case-study screenshot harness and available portfolio
  assets as sources. Include only reviewed screenshots with synthetic or
  properly anonymised data. Keep the case study self-contained using repository
  assets and an architecture diagram. Avoid claiming historical metrics or
  business outcomes without evidence.
- Retain Move37's proprietary licence statement and required third-party
  notices. Review the rights to redistribute third-party assets and code.
- Update the GitHub description and remove outdated links inviting users to
  use the service or submit contributions.

## Publication audit

Review the current tree, all branches and tags, reachable Git history,
historical PRs and issues (including comments and attachments), releases,
wiki if present, Actions logs and artifacts, and other material exposed by
the visibility change. Check for credentials, private links, customer or
colleague personal information, real financial documents, internal commercial
and operational information, and redistribution restrictions. Review PDF and
image fixtures and any captured tax-account screens for provenance and privacy.
Keep the detailed findings in a private working report with redacted evidence.

Remove unsuitable material from the publication tree. Historical exposure or
credentials require additional remediation, which may involve revocation,
history rewriting, or deletion of hosted artifacts. If this is necessary,
report the affected categories and seek approval for the specific destructive
or externally consequential action before proceeding. A current-tree deletion
alone does not remove a historical disclosure. Retain the current private
repository state until the audit and required remediation are complete.

## Repository closure

1. Disable the deployment, scheduled sub-processor check and AI corpus
   workflows and dependency PR creation before applying final repository
   changes. The AI corpus workflow can open its own PR on a push. Check for
   other PR producers, integrations and automatic merges. Keep the local-only
   PR verification workflow available for required closure checks; disable it
   after the final merge. Retain workflow files as engineering evidence where
   suitable after review.
2. Resolve the 23 open PRs identified during reconnaissance (21 bot PRs and
   two human-authored PRs, subject to a fresh inventory). Close routine
   dependency updates and review the human PRs for relevance, redundancy and
   merge risk. Default to closing superseded or unfinished changes. Existing
   release branches must not trigger a new deployment.
3. Use one final documentation/closure PR targeting `develop`, the current
   default branch, following the project's branch protection. Preserve
   the latest suitable application snapshot. Do not promote to production
   solely for the case study.
4. Close remaining issues with the appropriate closure reason. Confirm the
   repository contains no open PRs or issues, including the final closure PR.
5. Once the audit is complete and the public content verified, change the
   original repository to public and archive it. Archiving makes it read-only
   and prevents new issues and PRs. Verify these states via GitHub.

## Boundaries and verification

- This is a repository and portfolio closure. Do not access customer records,
  run paid AI processing, send messages, deploy, initiate charges, or delete
  live infrastructure. If the review discovers an active deployment or secret
  requiring separate decommissioning, report it as a decision for the owner.
- Check the README's links, rendered Markdown, images, architecture and
  historical claims. Use relevant documented repository checks for changes
  prior to merging the closure PR. Verify repository metadata, issue/PR counts,
  automation settings and archive status after completion.
- If publication safety cannot be established, leave the original private;
  provide a concise report of the remaining blocker and proposed remediation.
