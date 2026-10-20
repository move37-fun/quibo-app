"use client";

import { useEffect, useRef, useState } from "react";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { ALLOWED_STATEMENT_MIME } from "@/config/uploads";
import { caseRequestBody } from "@/lib/journey/case-navigation";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { validateStatementFiles } from "@/lib/uploads/files";

/** A file-specific picker replaces the failed record instead of adding a duplicate. */
export function FailedDocumentReplacement({
  name,
  fileRef,
  ownership,
  onReplaced,
}: {
  name: string;
  fileRef: string;
  ownership: CaseOwnership;
  onReplaced: () => void;
}) {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [status, setStatus] = useState<"failed" | "uploading" | "retrying">(
    "failed",
  );
  const [validation, setValidation] = useState<string | null>(null);
  async function replace(file: File) {
    const error = validateStatementFiles([file], 1);
    setValidation(error);
    if (error) return;
    setStatus("uploading");
    // A replacement transfer also gets one silent retry. The server's atomic
    // operation prevents two active records if an earlier response was lost.
    let attempt = 0;
    while (attempt < 2 && mounted.current) {
      if (attempt) setStatus("retrying");
      const form = new FormData();
      const proof = caseRequestBody(ownership);
      if (ownership.kind === "token") form.set("token", ownership.token);
      else form.set("ownership", JSON.stringify(proof.ownership));
      form.set("fileRef", fileRef);
      form.set("file", file);
      try {
        const response = await fetch("/api/upload/document-files/reupload", {
          method: "POST",
          body: form,
        });
        if (
          response.status === 409 &&
          (await response.json())?.pending === true
        ) {
          // Keep this selection until the sibling's claim releases. A pending
          // manifest swap is not a failed transfer and spends no retry attempt.
          await new Promise((resolve) => setTimeout(resolve, 4000));
          continue;
        }
        if (response.ok) {
          onReplaced();
          return;
        }
      } catch {
        /* Retry this file without stopping any sibling upload. */
      }
      attempt += 1;
    }
    if (!mounted.current) return;
    setStatus("failed");
    onReplaced();
  }
  if (status !== "failed")
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {status === "retrying" ? "Retrying…" : "Uploading…"}
      </p>
    );
  return (
    <div className="mt-1 space-y-2">
      <p className="text-destructive text-xs" role="alert">
        We couldn’t upload {name}. Please upload it again.
      </p>
      <FileDropzone
        variant="button"
        buttonText="Upload again"
        accept={ALLOWED_STATEMENT_MIME.join(",")}
        aria-label={`Choose a replacement for ${name}`}
        prompt={`Upload ${name} again`}
        onFiles={(files) => {
          const file = files?.[0];
          if (file) void replace(file);
        }}
      />
      {validation && (
        <p className="text-destructive text-xs" role="alert">
          {validation}
        </p>
      )}
    </div>
  );
}
