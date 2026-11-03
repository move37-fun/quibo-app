"use client";

import { useEffect, useRef, useState } from "react";
import { ParseRunner } from "@/components/admin/ParseRunner";
import { Button } from "@/components/ui/button";
import { ParseProgressList } from "@/components/upload/ParseProgressList";

type PreviewMode =
  | "source_pending"
  | "source_verified"
  | "source_rejected"
  | "original"
  | "success"
  | "failure"
  | "parsing"
  | "categorizing"
  | "paused"
  | "attention"
  | "balance_row"
  | "gap"
  | "processing_paused"
  | "status_error"
  | "needs_review";
type PreviewFile = {
  name: string;
  family: "bank" | "cis" | "credit_card";
  state: "retrying" | "read" | "failed";
  ref: string;
};

/** Local-only synthetic recovery scenarios exercise real controls without integrations. */
export function DocumentsPreview() {
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  const mode = useRef<PreviewMode>("original");
  const files = useRef<PreviewFile[]>([]);
  const reset = (next: PreviewMode) => {
    mode.current = next;
    files.current = ["bank", "cis", "credit_card"].map((family) => ({
      name: `Example ${family === "credit_card" ? "credit card" : family} statement.pdf`,
      family: family as PreviewFile["family"],
      state: "retrying",
      ref: `${family}-${crypto.randomUUID()}`,
    }));
    setVersion((value) => value + 1);
  };
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input);
      if (!url.startsWith("/api/")) return original(input, init);
      if (
        url === "/api/admin/bank-statements/synthetic-preview/resume-source" &&
        init?.method === "POST"
      )
        return Response.json({ kind: "queued" }, { status: 202 });
      if (url === "/api/upload/document-files/reupload") {
        const form = init?.body instanceof FormData ? init.body : null;
        const ref = form
          ? form.get("fileRef")
          : JSON.parse(String(init?.body)).fileRef;
        const selected = form?.get("file");
        const file = files.current.find((item) => item.ref === ref);
        if (!file) return Response.json({ ok: false }, { status: 400 });
        const activeVersion = files.current;
        await new Promise((resolve) => setTimeout(resolve, 3500));
        if (files.current !== activeVersion) return Response.json({ ok: true });
        file.state =
          selected instanceof File || mode.current === "success"
            ? "read"
            : "failed";
        if (selected instanceof File) file.name = selected.name;
        // The replacement is a new canonical identity, as in the real endpoint.
        file.ref = `${file.family}-${crypto.randomUUID()}`;
        return Response.json({ ok: true });
      }
      if (url !== "/api/upload/parse-status")
        return Response.json(
          { error: "Preview is read-only" },
          { status: 403 },
        );
      if (mode.current !== "success" && mode.current !== "failure") {
        const scenario = mode.current;
        const processingPaused = scenario === "processing_paused";
        const waiting =
          scenario === "parsing" ||
          scenario === "source_pending" ||
          processingPaused;
        const attention =
          scenario === "attention" ||
          scenario === "balance_row" ||
          scenario === "source_rejected";
        const file = {
          name: "Example bank statement.pdf",
          ...(scenario.startsWith("source_")
            ? {
                validationMode:
                  scenario === "source_verified"
                    ? "running_balances"
                    : scenario === "source_pending"
                      ? "source_pending"
                      : "source_rejected",
              }
            : {}),
          family: "bank",
          state:
            scenario === "needs_review"
              ? "needs_review"
              : waiting
                ? "waiting"
                : attention
                  ? "unreadable"
                  : "read",
          removeRef: "preview-bank-statement",
          ...(attention
            ? {
                reason:
                  scenario === "balance_row"
                    ? "payment_amount_missing"
                    : "does_not_add_up",
              }
            : {}),
          ...(processingPaused ? { processingPaused: true } : {}),
        };
        const includeCis = [
          "paused",
          "processing_paused",
          "attention",
          "gap",
        ].includes(scenario);
        const statementFiles =
          scenario === "gap"
            ? [
                { ...file, name: "Example April bank statement.pdf" },
                {
                  ...file,
                  name: "Example June bank statement.pdf",
                  removeRef: "preview-bank-statement-june",
                },
              ]
            : [file];
        const sortingState = {
          source_pending: "pending",
          source_verified: "done",
          source_rejected: "blocked",
          original: "done",
          parsing: "pending",
          categorizing: "running",
          paused: "paused",
          attention: "blocked",
          balance_row: "blocked",
          gap: "unchained",
          processing_paused: "paused",
          status_error: "unknown",
          needs_review: "pending",
        } as const;
        return Response.json({
          ok: true,
          progress: {
            files: statementFiles,
            uploads:
              scenario === "gap"
                ? [
                    {
                      receivedAt: null,
                      accountLabel: "Example account",
                      sortingState: "unchained",
                      files: statementFiles,
                    },
                  ]
                : [],
            read:
              (waiting || attention || scenario === "needs_review"
                ? 0
                : statementFiles.length) + (includeCis ? 1 : 0),
            total: statementFiles.length + (includeCis ? 1 : 0),
            spendLines: 12,
            merchants: 3,
            sorting: [],
            categorised: sortingState[scenario],
            reviewComplete: scenario === "original",
            blockedFamilies: [],
            cis: {
              files: includeCis
                ? [{ name: "Example CIS statement.pdf", state: "reconciled" }]
                : [],
              receivedAt: null,
              ...(scenario === "status_error" ? { stateReadFailed: true } : {}),
            },
            ...(processingPaused
              ? { processingPauses: [{ retryAt: null }] }
              : {}),
            restarted: false,
          },
        });
      }
      const row = (file: PreviewFile) => ({
        name: file.name,
        family: file.family,
        state:
          file.state === "retrying"
            ? "waiting"
            : file.state === "read"
              ? "read"
              : "unreadable",
        removeRef: file.ref,
        reuploadRef: file.ref,
        ...(file.state === "retrying" ? { automaticRetryRef: file.ref } : {}),
      });
      const bank = files.current
        .filter((file) => file.family !== "cis")
        .map(row);
      const cis = files.current
        .filter((file) => file.family === "cis")
        .map((file) => ({
          ...row(file),
          state:
            file.state === "read"
              ? "reconciled"
              : file.state === "failed"
                ? "failed"
                : "waiting",
        }));
      const complete = files.current.every((file) => file.state === "read");
      return Response.json({
        ok: true,
        progress: {
          files: bank,
          read: bank.filter((file) => file.state === "read").length,
          total: bank.length,
          spendLines: complete ? 12 : 0,
          merchants: complete ? 3 : 0,
          sorting: [],
          categorised: complete ? "done" : "pending",
          reviewComplete: complete,
          blockedFamilies: [],
          cis: {
            files: cis,
            receivedAt: null,
            uploads: [{ receivedAt: null, files: cis }],
          },
          restarted: false,
        },
      });
    };
    setReady(true);
    return () => {
      window.fetch = original;
    };
  }, []);
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <h1 className="text-2xl font-semibold">Documents</h1>
      <p className="text-muted-foreground text-sm">
        Local preview with synthetic data. Choose a scenario to see processing,
        warnings, or document recovery. Select Continue to Questions in a
        blocked scenario to reveal its requirements inside the card.
      </p>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["source_pending", "Checking source"],
            ["source_verified", "Source verified"],
            ["source_rejected", "Source rejected"],
            ["parsing", "Parsing"],
            ["categorizing", "Categorizing"],
            ["original", "Completed"],
            ["paused", "Sorting paused"],
            ["processing_paused", "Processing paused"],
            ["attention", "Needs attention"],
            ["balance_row", "Balance row issue"],
            ["gap", "Statement gap"],
            ["status_error", "Status unavailable"],
            ["needs_review", "Needs staff review"],
          ] as const
        ).map(([scenario, label]) => (
          <Button
            key={scenario}
            variant="outline"
            disabled={!ready}
            onClick={() => reset(scenario)}
          >
            {label}
          </Button>
        ))}
        <Button variant="outline" onClick={() => reset("success")}>
          Preview successful retry
        </Button>
        <Button variant="outline" onClick={() => reset("failure")}>
          Preview failed retry
        </Button>
      </div>
      {ready && (
        <ParseProgressList
          key={version}
          token="development-preview"
          presentation="documents"
          familiesDefaultOpen
          nextHref="#questions"
        />
      )}
      {ready && mode.current.startsWith("source_") && (
        <section
          aria-label="Synthetic admin source status"
          className="rounded-xl border p-5"
        >
          <h2 className="font-semibold">Admin status preview</h2>
          <ParseRunner
            sourceResumeEndpoint="/api/admin/bank-statements/synthetic-preview/resume-source"
            endpoint="/api/preview-disabled"
            readFailed={false}
            files={[
              {
                name: "Checking example.pdf",
                path: "synthetic-pending.pdf",
                status: "source_verification_pending",
                reconCode: null,
                detail: null,
              },
              {
                name: "Verified example.pdf",
                path: "synthetic-verified.pdf",
                status: "running_balances_verified",
                reconCode: null,
                detail: null,
              },
              {
                name: "Rejected example.pdf",
                path: "synthetic-rejected.pdf",
                status: "source_verification_failed",
                reconCode: "unsupported_layout",
                detail: null,
              },
            ]}
          />
        </section>
      )}
    </main>
  );
}
