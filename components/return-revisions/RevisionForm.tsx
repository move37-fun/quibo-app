"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ReturnCalculationExplanation } from "@/components/upload/ReturnCalculationExplanation";
import { formatPence } from "@/lib/expense-form/copy";
import {
  authorizedCalculationRows,
  authorizedRefundPence,
} from "@/lib/filing/paid-return";
import type {
  SecondCheckCode,
  SecondCheckFlag,
} from "@/lib/recompute/second-check";
import type {
  DraftRevision,
  RevisionCandidate,
} from "@/lib/return-revisions/types";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { downloadReturnPdf } from "./download-pdf";
import { RevisionProvider } from "./RevisionContext";
import { revisionHref } from "./RevisionVersionList";
export interface RevisionFormProps {
  ownership: CaseOwnership;
  draft: DraftRevision;
  candidate: RevisionCandidate;
  previousRefundPence: number;
  questionsHref: string;
  formHref: string;
}
export function RevisionForm({
  ownership,
  draft,
  candidate,
  previousRefundPence,
  questionsHref,
  formHref,
}: RevisionFormProps) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [flags, setFlags] = useState<readonly SecondCheckFlag[]>(
      candidate.flags,
    ),
    [acknowledged, setAcknowledged] = useState<SecondCheckCode[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [generation, setGeneration] = useState(0),
    [publishedId, setPublishedId] = useState<string | null>(null);
  function invalidate() {
    setGeneration((n) => n + 1);
    setAcknowledged([]);
    setError(
      "Your figures have changed. Review them and confirm each statement again.",
    );
    router.refresh();
  }
  async function publish(declarationId: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/return-revisions/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership,
          draftId: draft.id,
          declarationId,
          acknowledgedFlagCodes: acknowledged,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (
          result.error === "figure_changed" ||
          result.error === "declaration_required"
        ) {
          invalidate();
          return;
        }
        if (
          result.error === "second_check_flags" &&
          Array.isArray(result.flags)
        ) {
          setFlags(result.flags);
          setAcknowledged([]);
          setGeneration((n) => n + 1);
          setError(
            "Double-check the amounts below, then confirm each statement again.",
          );
          return;
        }
        throw new Error("publication_failed");
      }
      setPublishedId(result.revisionId);
      try {
        await downloadReturnPdf(ownership, result.revisionId);
      } catch {
        setError(
          "Your revised return is saved. Please try downloading it again.",
        );
      }
      router.refresh();
    } catch {
      setError(
        "We couldn't confirm your revised return just now. Your saved answers and original PDF are still available.",
      );
      router.refresh();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const refund = authorizedRefundPence(candidate.snapshot);
  return (
    <div className="space-y-6">
      <Card className="gap-5 rounded-3xl p-6 sm:p-8" aria-busy={busy}>
        <p className="text-sm font-semibold text-muted-foreground">
          Amendment draft
        </p>
        <h2 className="text-xl font-semibold">
          {refund < 0 ? "Your revised balance due" : "Your revised refund"}
        </h2>
        <p className="font-heading text-5xl font-bold tracking-tight tabular-nums sm:text-6xl">
          {formatPence(Math.abs(refund))}
        </p>
        <p className="text-sm text-muted-foreground">
          Previous confirmed{" "}
          {previousRefundPence < 0 ? "balance due" : "refund"}:{" "}
          {formatPence(Math.abs(previousRefundPence))}
        </p>
        <p className="text-base font-semibold">
          No additional payment required
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Saved edits do not replace your original or any confirmed version.
          Check your revised figures before confirming. HMRC decides the final
          amount.
        </p>
        <div className="flex flex-wrap gap-4 text-sm">
          <a href={questionsHref} className="underline">
            Review revised answers
          </a>
          <a
            href={formHref}
            className="underline"
            onClick={(event) => {
              event.preventDefault();
              void downloadReturnPdf(ownership).catch(() =>
                setError(
                  "We couldn't download the original just now. Please try again.",
                ),
              );
            }}
          >
            Download original PDF
          </a>
        </div>
        {flags.map((flag) => (
          <label
            htmlFor={`${draft.id}-${flag.code}-${encodeURIComponent(flag.merchantKey ?? "case")}`}
            key={`${flag.code}:${flag.merchantKey ?? "case"}`}
            className="flex items-start gap-3 rounded-lg border border-border p-4 text-sm"
          >
            <Checkbox
              id={`${draft.id}-${flag.code}-${encodeURIComponent(flag.merchantKey ?? "case")}`}
              checked={acknowledged.includes(flag.code)}
              onCheckedChange={(checked) =>
                setAcknowledged((prev) =>
                  checked
                    ? [...new Set([...prev, flag.code])]
                    : prev.filter((code) => code !== flag.code),
                )
              }
            />
            <span>{flag.message}</span>
          </label>
        ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {publishedId ? (
          <div className="space-y-3">
            <Button
              disabled={busy}
              onClick={() =>
                void downloadReturnPdf(ownership, publishedId).catch(() =>
                  setError("Please try downloading again."),
                )
              }
            >
              Download revised PDF
            </Button>
            <a
              href={revisionHref(formHref, publishedId)}
              className="block text-sm underline"
            >
              View confirmed revision
            </a>
          </div>
        ) : (
          <RevisionProvider
            revisionId={draft.id}
            editable={
              !busy && !flags.some((flag) => !acknowledged.includes(flag.code))
            }
          >
            <DeclarationGate
              key={`${candidate.digest}:${generation}`}
              ownership={ownership}
              revisionId={draft.id}
              expectedFigureDigest={candidate.digest}
              framed={false}
              heading="Confirm your revised return"
              intro="Review the revised figures and tick each statement. All four are required."
              ctaLabel="Confirm and download revised PDF"
              onInvalidated={invalidate}
              onConfirmed={(id) => void publish(id)}
            />
          </RevisionProvider>
        )}
      </Card>
      <ReturnCalculationExplanation
        rows={authorizedCalculationRows(candidate.snapshot)}
      />
    </div>
  );
}
