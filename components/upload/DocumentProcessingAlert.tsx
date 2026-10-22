import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { ParseProgress } from "@/lib/upload/parse-progress";
import { cn } from "@/lib/utils";

type ProcessingIssue = { title: string; description: string };

/** Name the observed issue without treating missing documents as an application bug. */
export function documentProcessingIssue(
  progress: ParseProgress,
  reading: boolean,
): ProcessingIssue | null {
  if (
    progress.files.some((file) => file.state === "needs_review") ||
    progress.cis?.files.some((file) => file.state === "needs_review")
  ) {
    return {
      title: "A statement needs review",
      description:
        "Reading was interrupted. Quibo needs to check this file before trying again.",
    };
  }
  if (progress.cis?.stateReadFailed) {
    return {
      title: "Document status unavailable",
      description:
        "We couldn’t load the CIS document status. Your documents are saved.",
    };
  }
  switch (progress.categorised) {
    case "unknown":
      return {
        title: "Document status unavailable",
        description:
          "We couldn’t check payment sorting. Your documents are saved.",
      };
    case "unchained":
      return {
        title: "Statements do not join up",
        description:
          "Payments from the affected uploads have not been categorized. Check the account details below for missing or corrected statements.",
      };
    case "blocked":
      return {
        title: "Some documents need attention",
        description:
          "Resolve the statement warnings below before their payments can be categorized.",
      };
    case "partial":
      return {
        title: "Some documents need attention",
        description:
          "Available payments have been categorized. Check the remaining statement warnings below.",
      };
    default:
      if (
        !reading &&
        (progress.files.some(
          (file) => file.state === "unreadable" || file.state === "missing",
        ) ||
          progress.cis?.files.some((file) => file.state === "failed"))
      ) {
        return {
          title: "Some documents need attention",
          description:
            "Some statements could not be checked. See the document statuses below for details.",
        };
      }
      return null;
  }
}

/** Studio alert-14 treatment, with the issue details kept in the same status region. */
export function DocumentProcessingAlert({
  issue,
  className,
}: {
  issue: ProcessingIssue;
  className?: string;
}) {
  return (
    <Alert
      variant="destructive"
      role="status"
      aria-label={issue.title}
      className={cn(
        "border-destructive/20 bg-destructive/5 gap-x-3 gap-y-1 p-4 *:[svg]:row-span-1",
        className,
      )}
    >
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>
        <h2 className="text-base font-semibold">{issue.title}</h2>
      </AlertTitle>
      <AlertDescription className="col-start-2 leading-relaxed">
        {issue.description}
      </AlertDescription>
    </Alert>
  );
}
