import type { ParseProgress } from "./parse-progress";

/** Explain the existing review gate using the same privacy-safe status shown on screen. */
export function documentRequirements(progress: ParseProgress): string[] {
  const requirements: string[] = [];
  const needsProcessingCheck =
    progress.processingPauses?.some((pause) => !pause.retryAt) === true;
  if (!progress.files.some((file) => (file.family ?? "bank") === "bank")) {
    requirements.push("Upload at least one bank statement.");
  }
  if (progress.cis?.stateReadFailed) {
    requirements.push(
      "We couldn’t check your CIS statements. Select Check again to refresh their status.",
    );
  } else if (!progress.cis?.files.length) {
    requirements.push(
      "Upload at least one CIS statement showing the tax taken off your pay.",
    );
  }

  for (const file of progress.files) {
    if (file.state === "waiting") {
      requirements.push(
        file.processingPaused
          ? needsProcessingCheck
            ? `Processing is paused for ${file.name} and needs a processing check. Select Check again to refresh its status.`
            : `Processing is paused for ${file.name}. We’ll continue automatically when it can resume.`
          : `Wait for ${file.name} to finish being read and checked.`,
      );
    } else if (file.state === "missing") {
      requirements.push(
        `We haven’t received ${file.name}. Send it again below.`,
      );
    } else if (file.state === "unreadable") {
      // The row owns the diagnosis and retry action. An AI or transport failure
      // says nothing about the quality of the customer's PDF.
      requirements.push(
        `We couldn’t finish checking ${file.name}. Resolve its warning below.`,
      );
    }
  }
  if (!progress.cis?.stateReadFailed) {
    for (const file of progress.cis?.files ?? []) {
      if (file.state === "failed") {
        requirements.push(
          `We couldn’t check ${file.name}. Send it again below.`,
        );
      } else if (file.state !== "reconciled" && file.state !== "held") {
        requirements.push(
          `Wait for ${file.name} to finish being read and checked.`,
        );
      }
    }
  }
  if (progress.cis?.processingActive) {
    requirements.push("Wait for the CIS statement checks to finish.");
  }

  // One account can be blocked while another is still sorting. The aggregate
  // state alone would hide the account that needs corrected statements.
  for (const upload of progress.uploads ?? []) {
    if (upload.sortingState === "unchained") {
      const account =
        upload.bankAccount?.label ??
        upload.cardAccount?.label ??
        upload.accountLabel ??
        "An uploaded account";
      requirements.push(
        `${account}: statements do not join up. Check the account warning below and send the missing or corrected statements.`,
      );
    } else if (upload.sortingState === "blocked") {
      const account =
        upload.bankAccount?.label ??
        upload.cardAccount?.label ??
        upload.accountLabel ??
        "An uploaded account";
      requirements.push(
        `${account}: some statements need attention before their payments can be sorted. Resolve the warnings below.`,
      );
    }
  }

  const hasStatements = progress.files.length > 0;
  if (hasStatements && progress.categorised !== "done") {
    switch (progress.categorised) {
      case "unknown":
        requirements.push(
          "We couldn’t check payment sorting. Select Check again to refresh its status.",
        );
        break;
      case "unchained":
        requirements.push(
          "Your statements do not join up. Check the affected accounts below and send the missing or corrected statements.",
        );
        break;
      case "blocked":
      case "partial":
        requirements.push(
          "Some payments have not been sorted. Resolve the statement warnings shown below.",
        );
        break;
      case "paused":
        requirements.push(
          needsProcessingCheck
            ? "Payment sorting is paused and needs a processing check. Select Check again to refresh its status."
            : "Payment sorting is paused. It will continue automatically when it can resume.",
        );
        break;
      default:
        requirements.push("Wait for payment sorting to finish.");
    }
  }
  // The server also checks active processing across batches; never infer completion
  // from the visible file counts when its authoritative gate is still closed.
  if (!requirements.length && progress.reviewComplete !== true) {
    requirements.push(
      "Wait for the document review to finish. Select Check again to refresh its status.",
    );
  }
  return [...new Set(requirements)];
}
