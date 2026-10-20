"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ParseProgressList } from "@/components/upload/ParseProgressList";

type PreviewMode =
  | "original"
  | "success"
  | "failure"
  | "parsing"
  | "categorizing"
  | "paused";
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
      if (
        ["original", "parsing", "categorizing", "paused"].includes(mode.current)
      )
        return Response.json({
          ok: true,
          progress: {
            files: [
              {
                name: "Example bank statement.pdf",
                family: "bank",
                state: mode.current === "parsing" ? "waiting" : "read",
                removeRef: "preview-bank-statement",
              },
            ],
            uploads: [],
            read: mode.current === "parsing" ? 0 : 1,
            total: 1,
            spendLines: 12,
            merchants: 3,
            sorting: [],
            categorised:
              mode.current === "categorizing"
                ? "running"
                : mode.current === "paused"
                  ? "paused"
                  : mode.current === "parsing"
                    ? "pending"
                    : "done",
            reviewComplete: mode.current === "original",
            blockedFamilies: [],
            cis: { files: [], receivedAt: null },
            restarted: false,
          },
        });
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
        Local preview with synthetic data. Select a retry scenario to check each
        document family.
      </p>
      <div className="flex flex-wrap gap-2">
        {(["parsing", "categorizing", "paused", "original"] as const).map(
          (scenario) => (
            <Button
              key={scenario}
              variant="outline"
              onClick={() => reset(scenario)}
            >
              {scenario === "original"
                ? "Completed"
                : scenario === "parsing"
                  ? "Parsing"
                  : scenario === "categorizing"
                    ? "Categorizing"
                    : "Paused"}
            </Button>
          ),
        )}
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
    </main>
  );
}
