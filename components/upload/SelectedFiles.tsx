"use client";

import { FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/uploads/files";

/**
 * What is attached but NOT yet sent — one row per file, each removable.
 *
 * Presented like CaseDocuments' "What you've sent us" on purpose: on the dashboard the
 * two sit inches apart and describe the same kind of thing, so a different treatment
 * would read as a different kind of object. The distinction is TENSE, and the heading
 * carries it: this list is what you are ABOUT to send, and every row can still be
 * taken back out.
 *
 * Before this existed the forms said only "3 files ready to send", so a subbie who
 * attached the wrong month, or the same month twice, had no way to notice before
 * submitting — and no way to fix it short of reloading the page.
 *
 * SHARED BY BOTH UPLOAD FORMS (bank statements and CIS statements). It was the bank
 * form's private component until the CIS form needed the same four behaviours; the
 * only thing that differs between the two is `maxFiles`, which is a prop for the
 * reason given on `useSelectedFiles` — the two caps are set by different things and
 * must not drift into each other.
 */
export function SelectedFiles({
  files,
  maxFiles,
  onRemove,
  onClear,
}: {
  files: readonly File[];
  maxFiles: number;
  onRemove: (index: number) => void;
  onClear: () => void;
}) {
  if (files.length === 0) return null;

  return (
    <div className="mt-3 rounded-lg border bg-muted/30 p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="font-semibold text-sm">
          Ready to send{" "}
          <span className="text-muted-foreground font-normal">
            ({files.length} of {maxFiles})
          </span>
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClear}
          className="h-auto px-2 py-1 text-xs"
        >
          Remove all
        </Button>
      </div>
      <ul className="flex flex-col gap-1">
        {files.map((file, index) => (
          // Keyed on the same triple the dedupe uses, which guarantees it is
          // unique — so no array index is needed. Two same-named files from
          // different contractors differ in size or timestamp and both survive.
          <li
            key={`${file.name}:${file.size}:${file.lastModified}`}
            className="flex items-center gap-2"
          >
            <FileText
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
            <span className="text-muted-foreground shrink-0 text-xs">
              {formatFileSize(file.size)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => onRemove(index)}
              // Names the file, because a list of identical "Remove" buttons is
              // unusable to a screen-reader user listing them.
              aria-label={`Remove ${file.name}`}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
