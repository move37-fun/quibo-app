"use client";

import { useState } from "react";
import {
  EMPTY_SELECTION,
  type FileSelection,
  type FileZone,
  validateForSubmit,
  zoneFor,
} from "./selection";

/**
 * The attach-before-you-send selection, shared by both upload forms.
 *
 * WHY A HOOK AND NOT TWO COPIES. The bank-statement form grew four behaviours the
 * CIS form never had: add in batches, remove one, remove all, and re-pick a file you
 * just removed. The CIS form replaced the whole selection on every pick, which is
 * the worse of the two defaults on the form that needs it MORE: a subbie gets a CIS
 * statement per month from every contractor, so twelve to twenty-four files is the
 * ordinary case, and a picker is a poor way to choose twenty-four things at once.
 * Duplicating the logic would have left two implementations of a dedupe rule and two
 * places for the file cap to drift from the validator.
 *
 * ⚠️ THE RULES THEMSELVES NOW LIVE IN ./selection, AND THIS IS A THIN WRAPPER OVER THEM.
 * The multi-account statement form holds N accounts in one array and needs the same
 * rules per account, and a hook cannot be called once per array element. Nothing about
 * this hook's behaviour or API changed in that extraction: it is still the right thing
 * to reach for in a form holding a fixed number of zones (both CIS forms, and the card
 * zone). Fix a selection rule in ./selection and every caller moves together.
 *
 * `maxFiles` is a PARAMETER because the two caps are genuinely different and must stay
 * so: bank statements are capped by the calendar, CIS statements by the calendar times
 * the number of contractors (twenty-four). Passing it here rather than reading a
 * constant is what stops one form's limit silently becoming the other's.
 *
 * Nothing here touches the network. It owns the selection and its error message; the
 * form owns submitting.
 */
export interface SelectedFilesState extends FileZone {
  /**
   * Validate for submission and store the result, returning it.
   *
   * The one place an EMPTY selection is an error, so a form can refuse to submit with
   * nothing attached. Returns the message rather than a boolean so the caller reads
   * `if (selected.validate()) return;`: a truthy value is a problem.
   */
  validate: () => string | null;
}

export function useSelectedFiles(maxFiles: number): SelectedFilesState {
  const [selection, setSelection] = useState<FileSelection>(EMPTY_SELECTION);

  return {
    // The rendering surface and the three actions come from the shared adapter, so this
    // hook and the multi-account form cannot drift about what "add" means.
    ...zoneFor(selection, maxFiles, setSelection),

    validate() {
      const checked = validateForSubmit(selection, maxFiles);
      setSelection(checked);
      return checked.error;
    },
  };
}
