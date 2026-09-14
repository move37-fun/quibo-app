"use client";

/**
 * The bank half of the statement upload's two drop zones, sibling to CardStatementZone.
 *
 * Lifted out of StatementUploadForm when that form learned to hold several accounts at
 * once: the zone is now rendered once PER ACCOUNT, so it had to become a component with
 * its own instance state rather than inline JSX with module-level ids.
 *
 * ⚠️ THE HINT'S id IS PER INSTANCE, and that is the whole reason `useId` is here. It was
 * a literal string while exactly one of these existed. Rendering three accounts would
 * have put three elements with the same id in one document, so every account's dropzone
 * would have pointed its `aria-describedby` at the FIRST account's hint: a screen reader
 * user filling in account three would be read account one's dates.
 *
 * Thin and presentational: it owns no selection state. The caller passes a `FileZone`,
 * which is either a hook-backed selection or one account's slice of the form's array
 * (see lib/uploads/selection.ts), so this component cannot tell the two apart and does
 * not need to.
 */

import { useId } from "react";
import { FieldError } from "@/components/ui/field";
import { FormControl, FormItem, FormLabel } from "@/components/ui/form";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_BANK_STATEMENT_FILES,
  MAX_STATEMENT_FILE_MB,
} from "@/config/uploads";
import type { FileZone } from "@/lib/uploads/selection";

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

export function BankStatementZone({ selected }: { selected: FileZone }) {
  const hintId = useId();

  return (
    <FormItem>
      {/* Labelled "Bank statements" (not bare "Statements") now that a second,
          credit-card zone sits alongside it: the two need distinct names so a
          subbie, and getByLabelText, can tell them apart. */}
      <FormLabel>
        Bank statements{" "}
        <span className="text-muted-foreground font-normal">
          (PDF or photo: up to {MAX_BANK_STATEMENT_FILES} files,{" "}
          {MAX_STATEMENT_FILE_MB}MB each)
        </span>
      </FormLabel>
      <p
        id={hintId}
        className="text-muted-foreground -mt-1 text-xs leading-relaxed"
      >
        Send every monthly statement that covers the year, for this account:
        usually 12, or {MAX_BANK_STATEMENT_FILES} if an April statement
        straddles the start and the end of the tax year. You can add them in
        batches. They build up in the list below. Then set{" "}
        <strong className="font-semibold">Period from</strong> to the start date
        on your <strong className="font-semibold">first</strong> statement, and{" "}
        <strong className="font-semibold">to</strong> the end date on your{" "}
        <strong className="font-semibold">last</strong> one, so the dates cover
        the whole set.
      </p>
      <FormControl>
        <FileDropzone
          multiple
          accept={ACCEPT}
          prompt="Add your bank statements"
          disabled={selected.atLimit}
          aria-describedby={hintId}
          onFiles={selected.add}
        />
      </FormControl>
      {selected.atLimit && (
        <p className="text-muted-foreground mt-1 text-xs">
          That&apos;s the maximum of {MAX_BANK_STATEMENT_FILES}. Remove one to
          swap it for another.
        </p>
      )}
      {selected.error && (
        <FieldError className="mt-1 font-medium">{selected.error}</FieldError>
      )}

      <SelectedFiles
        files={selected.files}
        maxFiles={MAX_BANK_STATEMENT_FILES}
        onRemove={selected.remove}
        onClear={selected.clear}
      />
    </FormItem>
  );
}
