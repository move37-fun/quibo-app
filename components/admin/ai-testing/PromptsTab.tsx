"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PROMPT_KINDS, type PromptKind } from "@/lib/ai-testing/types";
import type { PromptSummary, TestCaseDetail } from "./types";

const LABELS: Record<PromptKind, string> = {
  bank_parse: "Bank extraction",
  card_parse: "Credit card extraction",
  cis_parse: "CIS extraction",
  merchant_category: "Merchant categorization",
};

interface ComparedField {
  path: string;
  before: unknown;
  after: unknown;
  changed: boolean;
}
interface Comparison {
  files: {
    documentId: string;
    beforeOutcome: string;
    afterOutcome: string;
    fields: ComparedField[];
  }[];
  proposals: { merchant: string; fields: ComparedField[] }[];
  summary: {
    changedFields: number;
    comparedFiles: number;
    comparedGroups: number;
  };
}
interface ComparisonReceipt {
  draftId: string;
  draftRunId: string;
  baselineRunId: string;
  baselineVersionId: string;
  baselineHash: string;
  draftHash: string;
  kind: PromptKind;
}
interface CodeContract {
  settings: Record<
    PromptKind,
    { model: string; maxTokens: number; effort: string }
  >;
  schemaHashes: Record<PromptKind, string>;
  schemas: Record<PromptKind, unknown>;
}

async function api<T>(path: string, method: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(
      typeof result.error === "string" ? result.error : "Request failed",
    );
  }
  return (await response.json()) as T;
}

export function PromptsTab({
  prompts,
  detail,
  onRefresh,
  onStartDraft,
}: {
  prompts: PromptSummary[];
  detail: TestCaseDetail | null;
  onRefresh: () => Promise<void>;
  onStartDraft: (draftId: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<PromptKind>("bank_parse");
  const [selectedId, setSelectedId] = useState("");
  const [template, setTemplate] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [draftRunId, setDraftRunId] = useState("");
  const [baselineRunId, setBaselineRunId] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [receipt, setReceipt] = useState<ComparisonReceipt | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [contract, setContract] = useState<CodeContract | null>(null);

  const versions = prompts.filter((prompt) => prompt.kind === kind);
  const active = versions.find((prompt) => prompt.isActive);
  const selected =
    versions.find((prompt) => prompt.id === selectedId) ?? active;
  const draft = selected?.status === "draft" ? selected : null;
  const relevant =
    detail?.runs.filter((run) =>
      ["completed", "failed"].includes(run.status),
    ) ?? [];
  const draftRuns = relevant.filter(
    (run) => run.promptVersionIds[kind] === draft?.id,
  );
  const baselineRuns = relevant.filter(
    (run) => run.promptVersionIds[kind] === active?.id,
  );

  useEffect(() => {
    setTemplate(selected?.template ?? "");
    setChangeNote("");
  }, [selected?.template]);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/ai-testing/contract")
      .then(async (response) => {
        if (!response.ok) throw new Error("Code contract unavailable");
        return (await response.json()) as CodeContract;
      })
      .then((value) => {
        if (live) setContract(value);
      })
      .catch(() => {
        if (live) setContract(null);
      });
    return () => {
      live = false;
    };
  }, []);

  function clearComparison() {
    setComparison(null);
    setReceipt(null);
    setAcknowledged(false);
  }

  function selectKind(next: PromptKind) {
    setKind(next);
    setSelectedId("");
    setDraftRunId("");
    setBaselineRunId("");
    clearComparison();
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (cause) {
      setMessage(
        cause instanceof Error ? cause.message : "Action unavailable.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    await perform(async () => {
      const saved = await api<{ id: string }>(
        "/api/admin/ai-testing/prompts",
        "POST",
        { kind, template, changeNote },
      );
      await onRefresh();
      setSelectedId(saved.id);
      clearComparison();
      setMessage("Draft saved. Run it against a selected test case.");
    });
  }

  async function openComparison() {
    if (!draft || !draftRunId || !baselineRunId) return;
    await perform(async () => {
      const opened = await api<{
        comparison: Comparison;
        receipt: ComparisonReceipt;
      }>("/api/admin/ai-testing/comparisons", "POST", {
        draftId: draft.id,
        leftRunId: baselineRunId,
        rightRunId: draftRunId,
      });
      setComparison(opened.comparison);
      setReceipt(opened.receipt);
      setAcknowledged(false);
    });
  }

  async function acknowledge() {
    if (!receipt) return;
    await perform(async () => {
      await api("/api/admin/ai-testing/comparisons", "PATCH", {
        draftId: receipt.draftId,
        draftRunId: receipt.draftRunId,
        baselineRunId: receipt.baselineRunId,
      });
      setAcknowledged(true);
      setMessage(
        "Comparison acknowledged. Review the publication confirmation.",
      );
    });
  }

  async function publish() {
    if (!receipt || !acknowledged) return;
    await perform(async () => {
      await api("/api/admin/ai-testing/publish", "POST", {
        draftId: receipt.draftId,
        draftRunId: receipt.draftRunId,
        baselineRunId: receipt.baselineRunId,
      });
      await onRefresh();
      setConfirmOpen(false);
      clearComparison();
      setMessage(
        "Prompt published. New customer batches will use this version.",
      );
    });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <fieldset className="space-y-2">
        <legend className="sr-only">Prompt kinds</legend>
        {PROMPT_KINDS.map((item) => (
          <Button
            key={item}
            variant={item === kind ? "secondary" : "ghost"}
            className="w-full justify-start"
            onClick={() => selectKind(item)}
          >
            {LABELS[item]}
          </Button>
        ))}
      </fieldset>
      <div className="min-w-0 space-y-4">
        {message && (
          <p role="status" className="rounded-md border bg-muted p-2 text-sm">
            {message}
          </p>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {LABELS[kind]}
              {active && (
                <Badge variant="success">Published v{active.version}</Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block space-y-1 text-sm">
              Version
              <select
                className="flex h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                value={selected?.id ?? ""}
                onChange={(event) => {
                  setSelectedId(event.target.value);
                  clearComparison();
                }}
              >
                {versions.map((version) => (
                  <option key={version.id} value={version.id}>
                    v{version.version} · {version.status}
                    {version.isActive ? " · active" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="ai-prompt-text" className="block space-y-1 text-sm">
              Instruction text
              <Textarea
                id="ai-prompt-text"
                value={template}
                onChange={(event) => setTemplate(event.target.value)}
                className="min-h-52 font-mono text-xs"
              />
            </label>
            {selected && (
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>
                  Saved SHA-256:{" "}
                  <span className="break-all font-mono">
                    {selected.contentSha256}
                  </span>
                </p>
                <p>
                  Read-only assembled instructions: the parser adds its
                  code-owned schema and selected PDF; categorization adds a
                  separate dynamic merchant-group block.
                </p>
                <CollapsibleSection
                  title="Rendered instruction preview"
                  defaultOpen={false}
                  keepMounted
                >
                  <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-3 whitespace-pre-wrap">
                    {selected.renderedText}
                  </pre>
                </CollapsibleSection>
              </div>
            )}
            {contract && (
              <CollapsibleSection
                title="Code-owned model settings and response schema"
                defaultOpen={false}
                keepMounted
                className="text-xs"
              >
                <p className="mt-2">
                  Model: {contract.settings[kind].model} · Max tokens:{" "}
                  {contract.settings[kind].maxTokens} · Effort:{" "}
                  {contract.settings[kind].effort}
                </p>
                <p className="break-all text-muted-foreground">
                  Schema SHA-256: {contract.schemaHashes[kind]}
                </p>
                <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-3 whitespace-pre-wrap break-all">
                  {JSON.stringify(contract.schemas[kind], null, 2)}
                </pre>
                <p className="mt-2 text-muted-foreground">
                  The exact assembled request for a selected document is saved
                  with each test run.
                </p>
              </CollapsibleSection>
            )}
            {Boolean(selected?.publicationEvidence?.length) && (
              <CollapsibleSection
                title="Publication and comparison evidence"
                defaultOpen={false}
                keepMounted
                className="text-xs"
              >
                <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-3 whitespace-pre-wrap break-all">
                  {JSON.stringify(selected?.publicationEvidence, null, 2)}
                </pre>
              </CollapsibleSection>
            )}
            <label
              htmlFor="ai-prompt-change-note"
              className="block space-y-1 text-sm"
            >
              Change note
              <Input
                id="ai-prompt-change-note"
                value={changeNote}
                maxLength={1000}
                onChange={(event) => setChangeNote(event.target.value)}
                placeholder="Describe the intended change"
              />
            </label>
            <Button
              size="sm"
              disabled={
                busy || !template.trim() || changeNote.trim().length < 5
              }
              onClick={saveDraft}
            >
              Save new draft version
            </Button>
          </CardContent>
        </Card>
        {draft && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">
                Test and compare v{draft.version}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Choose a test case in Cases and runs. Run its current published
                prompt, then run this draft on the same documents.
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  busy ||
                  !detail?.documents.length ||
                  Boolean(detail.testCase.deletionStartedAt)
                }
                onClick={() => perform(() => onStartDraft(draft.id))}
              >
                Test draft on selected case
              </Button>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-sm">
                  Published baseline run
                  <select
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                    value={baselineRunId}
                    onChange={(event) => {
                      setBaselineRunId(event.target.value);
                      clearComparison();
                    }}
                  >
                    <option value="">Select run</option>
                    {baselineRuns.map((run) => (
                      <option key={run.id} value={run.id}>
                        {run.id.slice(0, 8)} · {run.status}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-sm">
                  Draft run
                  <select
                    className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                    value={draftRunId}
                    onChange={(event) => {
                      setDraftRunId(event.target.value);
                      clearComparison();
                    }}
                  >
                    <option value="">Select run</option>
                    {draftRuns.map((run) => (
                      <option key={run.id} value={run.id}>
                        {run.id.slice(0, 8)} · {run.status}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <Button
                size="sm"
                disabled={busy || !baselineRunId || !draftRunId}
                onClick={openComparison}
              >
                Open saved comparison
              </Button>
              {comparison && receipt && (
                <div className="space-y-3 rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <strong>Behavioral comparison</strong>
                    <Badge variant="secondary">
                      {comparison.summary.changedFields} changed fields
                    </Badge>
                    <span className="text-muted-foreground">
                      {comparison.summary.comparedFiles} files ·{" "}
                      {comparison.summary.comparedGroups} groups
                    </span>
                  </div>
                  {comparison.files.map((file) => (
                    <div key={file.documentId} className="text-sm">
                      <strong>File {file.documentId.slice(0, 8)}</strong> ·{" "}
                      {file.beforeOutcome} → {file.afterOutcome}
                      <FieldChanges fields={file.fields} />
                    </div>
                  ))}
                  {comparison.proposals.map((group) => (
                    <div key={group.merchant} className="text-sm">
                      <strong>
                        Merchant {group.merchant.split("\u0000").at(-1)}
                      </strong>
                      <FieldChanges fields={group.fields} />
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    This shows changed and unchanged output. It does not measure
                    accuracy.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || acknowledged}
                    onClick={acknowledge}
                  >
                    {acknowledged
                      ? "Comparison acknowledged"
                      : "I reviewed this comparison"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !acknowledged}
                    onClick={() => setConfirmOpen(true)}
                  >
                    Publish draft
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Publish {LABELS[kind]}?</DialogTitle>
            <DialogDescription>
              This changes the prompt selected for new customer batches.
              Existing batches keep their pinned version.
            </DialogDescription>
          </DialogHeader>
          {receipt && (
            <dl className="space-y-2 break-all text-xs">
              <div>
                <dt className="font-medium">Draft version and hash</dt>
                <dd>
                  v{draft?.version} · {receipt.draftHash}
                </dd>
              </div>
              <div>
                <dt className="font-medium">
                  Replaces published version and hash
                </dt>
                <dd>
                  {receipt.baselineVersionId} · {receipt.baselineHash}
                </dd>
              </div>
              <div>
                <dt className="font-medium">Published baseline run</dt>
                <dd>{receipt.baselineRunId}</dd>
              </div>
              <div>
                <dt className="font-medium">Draft run</dt>
                <dd>{receipt.draftRunId}</dd>
              </div>
            </dl>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy || !acknowledged} onClick={publish}>
              Confirm publication
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function FieldChanges({ fields }: { fields: ComparedField[] }) {
  if (!fields.length)
    return (
      <p className="text-xs text-muted-foreground">No comparable fields.</p>
    );
  return (
    <div className="mt-1 max-h-52 overflow-auto rounded-md bg-muted p-2 text-xs">
      {fields.map((field) => (
        <div
          key={field.path}
          className="grid grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)] gap-2 border-b py-1 last:border-0"
        >
          <span className="break-all">
            {field.path || "value"}{" "}
            {field.changed ? (
              <Badge variant="warning">Changed</Badge>
            ) : (
              <Badge variant="outline">Same</Badge>
            )}
          </span>
          <span className="break-all">
            {JSON.stringify(field.before)} → {JSON.stringify(field.after)}
          </span>
        </div>
      ))}
    </div>
  );
}
