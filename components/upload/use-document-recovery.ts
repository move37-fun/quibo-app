"use client";

import { useEffect, useRef, useState } from "react";
import { caseRequestBody } from "@/lib/journey/case-navigation";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import type { ParseProgress } from "@/lib/upload/parse-progress";

/** Run independently of collapsed rows, deduplicating both polling and Strict Mode effects. */
export function useDocumentRecovery<T extends ParseProgress>(
  progress: T | null,
  ownership: CaseOwnership,
  onChanged: () => void,
  enabled = true,
): T | null {
  const attempted = useRef(new Set<string>());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const proof = JSON.stringify(caseRequestBody(ownership));
  useEffect(() => {
    if (!enabled) return;
    const files = [
      ...(progress?.files ?? []),
      ...(progress?.cis?.files ?? []),
      ...(progress?.cis?.uploads?.flatMap((upload) => upload.files) ?? []),
    ];
    for (const file of files) {
      const fileRef = file.automaticRetryRef;
      if (!fileRef || attempted.current.has(fileRef)) continue;
      attempted.current.add(fileRef);
      // Start all files without awaiting a sibling. The database serializes the
      // brief manifest swaps, and bounds each file's retry across tabs/reloads.
      void (async () => {
        try {
          const response = await fetch("/api/upload/document-files/reupload", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...JSON.parse(proof), fileRef }),
          });
          if (response.status === 409) {
            const body = await response.json();
            if (body?.pending === true) {
              // Existing work continues. A later status poll may retry the
              // replacement; waiting for a claim does not spend its allowance.
              attempted.current.delete(fileRef);
              return;
            }
          }
          if (!response.ok) throw new Error("replacement_failed");
        } catch {
          setFailed((current) => new Set([...current, fileRef]));
        }
        changed.current();
      })();
    }
  }, [progress, proof, enabled]);
  if (!progress || failed.size === 0) return progress;
  const bank = (file: T["files"][number]) =>
    file.automaticRetryRef && failed.has(file.automaticRetryRef)
      ? {
          ...file,
          state: "unreadable" as const,
          automaticRetryRef: undefined,
          reason: null,
        }
      : file;
  const cis = (file: NonNullable<T["cis"]>["files"][number]) =>
    file.automaticRetryRef && failed.has(file.automaticRetryRef)
      ? {
          ...file,
          state: "failed" as const,
          removeRef: file.automaticRetryRef,
          automaticRetryRef: undefined,
        }
      : file;
  return {
    ...progress,
    files: progress.files.map(bank),
    uploads: progress.uploads?.map((upload) => ({
      ...upload,
      files: upload.files.map(bank),
    })),
    cis: progress.cis
      ? {
          ...progress.cis,
          files: progress.cis.files.map(cis),
          uploads: progress.cis.uploads?.map((upload) => ({
            ...upload,
            files: upload.files.map(cis),
          })),
        }
      : progress.cis,
  };
}
