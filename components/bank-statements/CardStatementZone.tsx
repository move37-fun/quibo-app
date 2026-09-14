"use client";

/**
 * The credit-card half of page 5's statement upload (Rich, 2026-09-04: "Next page bank
 * statements, and c[redit] card if they use also/instead"). A SIBLING drop zone to the
 * bank-statement one inlined in StatementUploadForm, not a per-file tag on a single zone
 * — the zone a file is dropped in on the client IS its source type (`StatementSourceType`,
 * matching the discriminator Task 7 added on `parsed_statements`). That is one decision
 * per submission instead of N, and today's batch still carries only one
 * `accountLabel`/period for the whole thing, which could never describe a mixed batch on
 * its own.
 *
 * Rendered only where the calling form wires it up (StatementUploadForm gates it to the
 * "session" and "token" ownership doors — page 5 of the calculator journey and the
 * tokenised /upload/[token] page; the dashboard door alone stays bank-only, because its
 * route reads no `cardFiles`. See that file and lib/bank-statements/store.ts).
 *
 * Deliberately a THIN presentational component: it owns none of the selection state, so
 * the parent's single onSubmit can validate and combine both zones without reaching
 * into this component's internals. The `selected` prop is a `FileZone`, which is either
 * a hook-backed selection or one account's slice of the multi-account form's array
 * (lib/uploads/selection.ts). This component cannot tell the two apart, which is what
 * lets it render once per account without knowing accounts exist.
 */

import { useId } from "react";
import { FieldError } from "@/components/ui/field";
import { FormControl, FormItem, FormLabel } from "@/components/ui/form";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILE_MB,
} from "@/config/uploads";
import type { FileZone } from "@/lib/uploads/selection";

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

export function CardStatementZone({ selected }: { selected: FileZone }) {
  const files = selected.files;
  // Per instance, not a literal: this zone renders once per account now, and three
  // copies of one id would point every account's dropzone at the first account's hint.
  const hintId = useId();

  return (
    <FormItem>
      <FormLabel>
        Credit card statements{" "}
        <span className="text-muted-foreground font-normal">
          (PDF or photo: up to {MAX_CARD_STATEMENT_FILES} files,{" "}
          {MAX_STATEMENT_FILE_MB}MB each)
        </span>
      </FormLabel>
      <p
        id={hintId}
        className="text-muted-foreground -mt-1 text-xs leading-relaxed"
      >
        As well as your bank, or instead of it, if that’s where your work
        spending goes.
      </p>
      <FormControl>
        <FileDropzone
          multiple
          accept={ACCEPT}
          prompt="Add your credit card statements"
          disabled={selected.atLimit}
          aria-describedby={hintId}
          onFiles={selected.add}
        />
      </FormControl>
      {selected.atLimit && (
        <p className="text-muted-foreground mt-1 text-xs">
          That’s the maximum of {MAX_CARD_STATEMENT_FILES}. Remove one to swap
          it for another.
        </p>
      )}
      {selected.error && (
        <FieldError className="mt-1 font-medium">{selected.error}</FieldError>
      )}

      <SelectedFiles
        files={files}
        maxFiles={MAX_CARD_STATEMENT_FILES}
        onRemove={selected.remove}
        onClear={selected.clear}
      />
    </FormItem>
  );
}
