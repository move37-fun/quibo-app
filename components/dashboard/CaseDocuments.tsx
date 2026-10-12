"use client";

import { FileText, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DocumentFamilyGroup } from "@/components/upload/DocumentFamilyGroup";
import { RemoveUploadedStatement } from "@/components/upload/RemoveUploadedStatement";
import type { CaseDocuments as CaseDocumentsData } from "@/lib/dashboard/documents";

/**
 * The signed-in customer's own record of what they have sent us.
 *
 * THE GAP THIS CLOSES: no customer surface listed a single uploaded file. A subbie who
 * photographed statements on a building site had no way to check they arrived, which
 * months were already covered, or whether their CIS statements got through — the
 * dashboard looked identical before and after an upload.
 *
 * A file is addressed by GROUP + INDEX, never by a storage path: paths and CIS upload
 * tokens are credentials and never reach this component. Clicking asks the server to
 * mint a 60-second signed URL, which is audited before it is handed over — so a failure
 * here can legitimately mean "we could not record that you opened it", and that case is
 * reported rather than retried silently.
 */
export function CaseDocuments({
  leadId,
  documents,
  allowRemoval = false,
}: {
  leadId: string;
  documents: CaseDocumentsData;
  allowRemoval?: boolean;
}) {
  const { statements, cis, readFailed } = documents;
  const hasAny = statements.length > 0 || cis.length > 0;

  // Nothing sent and nothing broken: the upload card below already says what to do, so a
  // second empty card would just be noise.
  if (!hasAny && !readFailed) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>What you&apos;ve sent us</CardTitle>
        <CardDescription>
          {hasAny
            ? "Tap any document to open it. Links last a minute, so tap again if it expires."
            : "We couldn't load your documents just now."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {readFailed && hasAny ? (
          <p className="text-sm text-muted-foreground">
            Some of your documents couldn&apos;t be loaded just now. Nothing has
            been lost. Try refreshing in a moment.
          </p>
        ) : null}

        {cis.length > 0 ? (
          <DocumentFamilyGroup
            title="CIS statements"
            count={cis.reduce((count, group) => count + group.files.length, 0)}
          >
            {cis.map((group) => (
              <DocumentGroup
                key={group.id}
                leadId={leadId}
                kind="cis"
                groupId={group.id}
                meta={formatDate(group.receivedAt)}
                files={group.files}
                allowRemoval={allowRemoval}
              />
            ))}
          </DocumentFamilyGroup>
        ) : null}

        {(["bank", "credit_card"] as const).map((family) => {
          // Filtering keeps each file's original index, which addresses the stored batch.
          const groups = statements
            .map((group) => ({
              ...group,
              files: group.files.filter(
                (file) => (file.sourceType ?? "bank") === family,
              ),
            }))
            .filter((group) => group.files.length > 0);
          return groups.length > 0 ? (
            <DocumentFamilyGroup
              key={family}
              title={
                family === "bank" ? "Bank statements" : "Credit card statements"
              }
              count={groups.reduce(
                (count, group) => count + group.files.length,
                0,
              )}
            >
              {groups.map((group) => (
                <DocumentGroup
                  key={group.id}
                  leadId={leadId}
                  kind="statement"
                  groupId={group.id}
                  meta={statementMeta(group)}
                  files={group.files}
                  allowRemoval={allowRemoval}
                />
              ))}
            </DocumentFamilyGroup>
          ) : null;
        })}
      </CardContent>
    </Card>
  );
}

/** One upload action and the files it carried. */
function DocumentGroup({
  leadId,
  kind,
  groupId,
  meta,
  files,
  allowRemoval,
}: {
  leadId: string;
  kind: "statement" | "cis";
  groupId: string;
  meta: string | null;
  files: CaseDocumentsData["statements"][number]["files"];
  allowRemoval: boolean;
}) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      {meta ? (
        <p className="mb-2 text-muted-foreground text-xs">{meta}</p>
      ) : null}
      {files.length === 0 ? (
        // The row proves they sent something even when the file listing failed, and
        // saying so beats rendering an empty group with no explanation.
        <p className="text-muted-foreground text-sm">
          Received: we couldn&apos;t list the files just now.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {files.map((file) => (
            <li key={`${groupId}:${file.index}`}>
              <DocumentButton
                leadId={leadId}
                kind={kind}
                groupId={groupId}
                index={file.index}
                name={file.name}
                sizeBytes={file.sizeBytes}
              />
              {allowRemoval && file.removeRef && (
                <RemoveUploadedStatement
                  ownership={{ kind: "session", leadId }}
                  fileRef={file.removeRef}
                  name={file.name}
                  onRemoved={() => window.location.reload()}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type FailureKind = "audit" | "unavailable";

function DocumentButton({
  leadId,
  kind,
  groupId,
  index,
  name,
  sizeBytes,
}: {
  leadId: string;
  kind: "statement" | "cis";
  groupId: string;
  index: number;
  name: string;
  sizeBytes: number | null;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FailureKind | null>(null);

  async function open() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/documents/file-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId, kind, groupId, index }),
      });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (res.ok && data?.url) {
        window.open(data.url, "_blank", "noopener,noreferrer");
      } else {
        setError(data?.error === "audit_unavailable" ? "audit" : "unavailable");
      }
    } catch {
      setError("unavailable");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        // `whitespace-normal` because the label is a FILE NAME the subbie chose —
        // "HSBC statement April 2026 (1).pdf" and worse — and Button's base sets
        // `whitespace-nowrap`, which `h-auto` does not undo. Same fix as the
        // QuestionRunner option buttons.
        className="h-auto justify-start gap-2 px-2 py-1.5 text-left whitespace-normal"
        onClick={open}
        disabled={loading}
      >
        {loading ? (
          <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
        ) : (
          <FileText className="size-4 shrink-0" aria-hidden />
        )}
        <span className="break-all">{name}</span>
        {sizeBytes !== null ? (
          <span className="text-muted-foreground text-xs">
            {formatSize(sizeBytes)}
          </span>
        ) : null}
      </Button>
      {error ? (
        <span className="text-destructive text-xs">
          {error === "audit"
            ? "We couldn't record that you opened this, so we didn't open it. Please try again."
            : "We couldn't open this just now."}
        </span>
      ) : null}
    </div>
  );
}

/** The upload receipt date and optional account label. */
function statementMeta(
  group: CaseDocumentsData["statements"][number],
): string | null {
  const parts: string[] = [];
  const sent = formatDate(group.uploadedAt);
  if (sent) parts.push(sent);
  if (group.accountLabel) parts.push(group.accountLabel);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `Sent ${date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })}`;
}

/** Rounded to the nearest sensible unit — this is reassurance, not an audit figure. */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
