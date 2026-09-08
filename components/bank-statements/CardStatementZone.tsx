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
 * "session" ownership door — page 5 of the calculator journey; the token and dashboard
 * doors stay bank-only for now, see that file and lib/bank-statements/store.ts).
 *
 * Deliberately a THIN presentational component: it owns none of the selection state
 * (that lives in the parent's `useSelectedFiles` instance, passed in as `selected`) so
 * the parent's single onSubmit can validate and combine both zones without reaching
 * into this component's internals.
 */

import { FieldError } from "@/components/ui/field";
import { FormControl, FormItem, FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { SelectedFiles } from "@/components/upload/SelectedFiles";
import {
  ALLOWED_STATEMENT_MIME,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILE_MB,
} from "@/config/uploads";
import type { SelectedFilesState } from "@/lib/uploads/use-selected-files";

const ACCEPT = ALLOWED_STATEMENT_MIME.join(",");

export function CardStatementZone({
  selected,
}: {
  selected: SelectedFilesState;
}) {
  const files = selected.files;

  return (
    <FormItem>
      <FormLabel>
        Credit card statements{" "}
        <span className="text-muted-foreground font-normal">
          (PDF or photo — up to {MAX_CARD_STATEMENT_FILES} files,{" "}
          {MAX_STATEMENT_FILE_MB}MB each)
        </span>
      </FormLabel>
      <p
        id="card-statement-upload-hint"
        className="text-muted-foreground -mt-1 text-xs leading-relaxed"
      >
        As well as your bank, or instead of it, if that’s where your work
        spending goes.
      </p>
      <FormControl>
        <Input
          type="file"
          multiple
          accept={ACCEPT}
          // See the note on the bank-statement input in StatementUploadForm: the
          // stock Input is h-8/py-1, shorter than the file-selector button, so the
          // vertical padding is dropped and the button centred instead.
          className="cursor-pointer py-0 file:align-middle"
          disabled={selected.atLimit}
          aria-describedby="card-statement-upload-hint"
          onChange={(e) => {
            selected.add(e.target.files);
            // Clear the native value so the SAME file can be picked again after
            // being removed — see the identical note on the bank-statement input.
            e.target.value = "";
          }}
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
