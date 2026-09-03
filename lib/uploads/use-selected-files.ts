"use client";

import { useState } from "react";
import { validateStatementFiles } from "./files";

/**
 * The attach-before-you-send selection, shared by both upload forms.
 *
 * WHY A HOOK AND NOT TWO COPIES. The bank-statement form grew four behaviours the
 * CIS form never had — add in batches, remove one, remove all, and re-pick a file you
 * just removed — and the CIS form replaced the whole selection on every pick. That is
 * the worse of the two defaults on the form that needs it MORE: a subbie gets a CIS
 * statement per month from every contractor, so twelve to twenty-four files is the
 * ordinary case, and a picker is a poor way to choose twenty-four things at once.
 * Duplicating the logic would have left two implementations of a dedupe rule and two
 * places for the file cap to drift from the validator.
 *
 * `maxFiles` is a PARAMETER because the two caps are genuinely different and must stay
 * so: bank statements are capped by the calendar (twelve months), CIS statements by
 * the calendar times the number of contractors (twenty-four). Passing it here rather
 * than reading a constant is what stops one form's limit silently becoming the other's.
 *
 * Nothing here touches the network. It owns the selection and its error message; the
 * form owns submitting.
 */
export interface SelectedFilesState {
  files: readonly File[];
  /**
   * The current problem with the selection, or null.
   *
   * Null for an EMPTY selection, which is deliberate: "you haven't attached anything"
   * is not yet a mistake while someone is still filling the form in. It becomes one
   * only at submit, which is what `validate()` is for.
   */
  error: string | null;
  /** At the cap — the file input should be disabled and say why. */
  atLimit: boolean;
  /** Add to the selection. Never replaces it. */
  add: (list: FileList | null) => void;
  remove: (index: number) => void;
  /** Back to empty, with no error. Also the reset for a second batch. */
  clear: () => void;
  /**
   * Validate for submission and store the result, returning it.
   *
   * The one place an EMPTY selection is an error, so a form can refuse to submit with
   * nothing attached. Returns the message rather than a boolean so the caller reads
   * `if (selected.validate()) return;` — a truthy value is a problem.
   */
  validate: () => string | null;
}

/** Identity for dedupe. See `add` for why size and timestamp are in it. */
const identityOf = (file: File) =>
  `${file.name}:${file.size}:${file.lastModified}`;

const describe = (files: readonly File[]) =>
  files.map((file) => ({
    name: file.name,
    size: file.size,
    type: file.type,
  }));

export function useSelectedFiles(maxFiles: number): SelectedFilesState {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  /** Store a candidate list and re-run the shared validator over it. */
  function apply(next: File[]) {
    setFiles(next);
    setError(
      next.length === 0
        ? null
        : validateStatementFiles(describe(next), maxFiles),
    );
  }

  return {
    files,
    error,
    atLimit: files.length >= maxFiles,

    /**
     * ADDS to the selection rather than replacing it.
     *
     * A full year is twelve statements or more, and people pick a few, then a few
     * more. Replacing meant the second pick silently discarded the first — and it
     * also made "remove one file" meaningless, since there was no way back to eleven
     * without redoing all of them.
     *
     * Deduped on name + size + lastModified, so picking the same file twice is a
     * no-op instead of uploading it twice. NOT on name alone: two contractors
     * genuinely both produce "statement.pdf", and dropping the second would lose a
     * real document with nothing on screen to say so.
     */
    add(list: FileList | null) {
      const picked = list ? Array.from(list) : [];
      if (picked.length === 0) return;

      const seen = new Set(files.map(identityOf));
      apply([...files, ...picked.filter((f) => !seen.has(identityOf(f)))]);
    },

    remove(index: number) {
      apply(files.filter((_, i) => i !== index));
    },

    clear() {
      apply([]);
    },

    validate() {
      const problem = validateStatementFiles(describe(files), maxFiles);
      setError(problem);
      return problem;
    },
  };
}
