"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  TestFileResult,
  TestProposalResult,
} from "@/lib/ai-testing/results";
import type { TestRunRecord } from "@/lib/ai-testing/types";

interface RunResult {
  run: TestRunRecord;
  files: TestFileResult[];
  proposals: TestProposalResult[];
}

export function RunDetail({ runId }: { runId: string }) {
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteStatus, setNoteStatus] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setResult(null);
    setError(null);
    setNoteStatus(null);
    fetch(`/api/admin/ai-testing/runs/${runId}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load this run.");
        return (await response.json()) as RunResult;
      })
      .then((value) => {
        if (live) {
          setResult(value);
          setNote(value.run.note ?? "");
        }
      })
      .catch((cause: unknown) => {
        if (live)
          setError(cause instanceof Error ? cause.message : "Run unavailable.");
      });
    return () => {
      live = false;
    };
  }, [runId]);

  // Notes are the only editable part of a saved run; extraction evidence stays immutable.
  async function saveNote() {
    setBusy(true);
    setNoteStatus(null);
    try {
      const response = await fetch(`/api/admin/ai-testing/runs/${runId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      if (!response.ok) throw new Error("Could not save this note. Try again.");
      setNoteStatus("Note saved.");
    } catch (cause) {
      setNoteStatus(
        cause instanceof Error ? cause.message : "Note unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function openPdf(documentId: string) {
    const preview = window.open("", "_blank");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/file-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId }),
      });
      if (!response.ok) throw new Error("PDF access is unavailable.");
      const { url } = (await response.json()) as { url: string };
      if (preview) preview.location.href = url;
      else window.location.href = url;
    } catch (cause) {
      preview?.close();
      setError(cause instanceof Error ? cause.message : "PDF unavailable.");
    } finally {
      setBusy(false);
    }
  }

  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  if (!result)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading run…
      </p>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">Run {result.run.id.slice(0, 8)}</h3>
        <Badge
          variant={
            result.run.status === "completed"
              ? "success"
              : result.run.status === "failed"
                ? "destructive"
                : "secondary"
          }
        >
          {result.run.status}
        </Badge>
        <span className="text-xs text-muted-foreground">{result.run.id}</span>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`run-note-${runId}`}>Internal run note</Label>
        <Textarea
          id={`run-note-${runId}`}
          value={note}
          maxLength={1000}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button variant="outline" size="sm" disabled={busy} onClick={saveNote}>
          Save note
        </Button>
        {noteStatus && (
          <p role="status" className="text-sm">
            {noteStatus}
          </p>
        )}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {result.files.map((file) => (
          <Card key={file.document.documentId}>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="min-w-0 truncate text-sm">
                {file.document.name}
              </CardTitle>
              <Badge
                variant={
                  file.outcome === "reconciled"
                    ? "success"
                    : file.outcome === "failed"
                      ? "destructive"
                      : "secondary"
                }
              >
                {file.outcome}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="text-muted-foreground">
                {file.document.documentType.replace("_", " ")} · {file.attempts}{" "}
                attempt{file.attempts === 1 ? "" : "s"}
              </p>
              {file.code && (
                <p className="text-destructive">Reason: {file.code}</p>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => openPdf(file.document.documentId)}
              >
                Open source PDF
              </Button>
              {file.parsed !== null && (
                <CollapsibleSection
                  title="Validated extraction"
                  defaultOpen={false}
                  keepMounted
                >
                  <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap break-all">
                    {JSON.stringify(file.parsed, null, 2)}
                  </pre>
                </CollapsibleSection>
              )}
              <p className="break-all text-muted-foreground">
                Prompt {file.promptSha256 ?? "unavailable"}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Expense proposals</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {result.proposals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No proposals in this run.
            </p>
          ) : (
            result.proposals.map((proposal) => (
              <div
                key={`${proposal.batchId}:${proposal.merchantKey}`}
                className="rounded-md border p-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{proposal.merchantKey}</strong>
                  <Badge variant="outline">{proposal.outcome}</Badge>
                </div>
                <p>
                  Model: {proposal.modelCategory ?? "unplaceable"} ·{" "}
                  {proposal.modelConfidence ?? "no confidence"}
                </p>
                {proposal.modelReason && (
                  <p className="text-muted-foreground">
                    Model reason: {proposal.modelReason}
                  </p>
                )}
                {proposal.codeOverride && (
                  <p className="text-destructive">
                    Code override: {proposal.codeOverride}
                  </p>
                )}
                {proposal.category !== proposal.modelCategory && (
                  <p>Final proposal: {proposal.category ?? "none"}</p>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Exact saved requests</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {result.run.requestSnapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No model request was sent.
            </p>
          ) : (
            result.run.requestSnapshots.map((snapshot, index) => (
              <CollapsibleSection
                key={JSON.stringify(snapshot)}
                title={`Request ${index + 1} · ${String(snapshot.kind ?? "unknown")}`}
                defaultOpen={false}
                keepMounted
              >
                <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap break-all">
                  {JSON.stringify(snapshot, null, 2)}
                </pre>
              </CollapsibleSection>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
