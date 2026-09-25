/**
 * The rules for a working set of files someone is building up in a form: what counts as
 * "already attached", when the set is too big, and when an empty set is a mistake.
 *
 * Pure and React-free ON PURPOSE. These rules used to live inside `useSelectedFiles`,
 * where they were reachable only by rendering a form and holding one `useState` per
 * zone. The multi-account statement form holds N accounts in ONE array and needs the
 * same rules per account, and a hook cannot be called once per array element. The
 * alternative (a child component per account owning its own hook, mirrored back up to
 * the parent) would have been two copies of one truth, drifting on every remove.
 *
 * So the rules live here, `useSelectedFiles` is a thin wrapper over them for the forms
 * that hold exactly one or two zones (both CIS forms, and the card zone), and the
 * multi-account form applies them to each element of its array. Neither can drift about
 * what a duplicate is, because there is one implementation.
 *
 * The client guard is a courtesy; the server always re-validates and is authoritative.
 */

import { validateStatementFiles } from "./files";

/** A working set of files, plus the current problem with it (null when there is none). */
export interface FileSelection {
  readonly files: readonly File[];
  /**
   * The current problem with the selection, or null.
   *
   * Null for an EMPTY selection, which is deliberate: "you haven't attached anything"
   * is not yet a mistake while someone is still filling the form in. It becomes one
   * only at submit, which is what `validateForSubmit` is for.
   */
  readonly error: string | null;
}

export const EMPTY_SELECTION: FileSelection = { files: [], error: null };

/**
 * Identity for dedupe: name AND size AND timestamp, never the name alone.
 *
 * Two contractors genuinely both produce "statement.pdf", and dropping the second
 * would lose a real document with nothing on screen to say so.
 */
const identityOf = (file: File) =>
  `${file.name}:${file.size}:${file.lastModified}`;

/** `validateStatementFiles` takes the minimal shape, not the whole File. */
const describe = (files: readonly File[]) =>
  files.map((file) => ({ name: file.name, size: file.size, type: file.type }));

/** Re-run the shared validator over a candidate set, under the lenient-while-empty rule. */
function revised(files: readonly File[], maxFiles: number): FileSelection {
  return {
    files,
    error:
      files.length === 0
        ? null
        : validateStatementFiles(describe(files), maxFiles),
  };
}

/**
 * Add to a selection rather than replacing it.
 *
 * A full year is twelve statements or more, and people pick a few, then a few more.
 * Replacing meant the second pick silently discarded the first, and it also made
 * "remove one file" meaningless, since there was no way back to eleven without redoing
 * all of them. Picking the same file twice is a no-op rather than a double upload.
 *
 * Takes a FileList as readily as an array: the dropzone hands over `input.files`.
 */
export function addFiles(
  current: FileSelection,
  picked: FileList | readonly File[] | null,
  maxFiles: number,
): FileSelection {
  const incoming = picked ? Array.from(picked) : [];
  if (incoming.length === 0) return current;

  const seen = new Set(current.files.map(identityOf));
  return revised(
    [
      ...current.files,
      ...incoming.filter((file) => {
        const identity = identityOf(file);
        if (seen.has(identity)) return false;
        // Also cover repeated entries within this single picker/drop event.
        seen.add(identity);
        return true;
      }),
    ],
    maxFiles,
  );
}

/** Drop the file at `index`, re-running the validator so an over-cap error clears itself. */
export function removeFile(
  current: FileSelection,
  index: number,
  maxFiles: number,
): FileSelection {
  return revised(
    current.files.filter((_, i) => i !== index),
    maxFiles,
  );
}

/**
 * Validate for submission: the ONE place an empty selection is an error, so a form can
 * refuse to send nothing.
 */
export function validateForSubmit(
  current: FileSelection,
  maxFiles: number,
): FileSelection {
  return {
    files: current.files,
    error: validateStatementFiles(describe(current.files), maxFiles),
  };
}

/** At the cap: the file input should be disabled and say why. */
export function isAtLimit(current: FileSelection, maxFiles: number): boolean {
  return current.files.length >= maxFiles;
}

/**
 * What a drop-zone component needs in order to render: the files, the current problem,
 * whether the picker should be disabled, and the three things a subbie can do to it.
 *
 * Deliberately smaller than `SelectedFilesState`: a zone renders, it never decides
 * whether a form may be submitted, so `validate` is not part of this. That is what lets
 * ONE zone component serve both a hook-backed form (a fixed number of zones) and the
 * multi-account form (one zone per element of an array), with no dead method on either.
 */
export interface FileZone {
  files: readonly File[];
  error: string | null;
  atLimit: boolean;
  add: (list: FileList | null) => void;
  remove: (index: number) => void;
  clear: () => void;
}

/**
 * Wrap a selection, and a way to store the next one, as the surface a zone renders from.
 *
 * The indirection earns its place by being the ONE implementation of what add, remove
 * and clear do: `useSelectedFiles` stores the result in its own `useState`, while the
 * multi-account form stores it back into one element of its accounts array. Neither
 * re-implements the actions, so they cannot drift.
 */
export function zoneFor(
  selection: FileSelection,
  maxFiles: number,
  store: (next: FileSelection) => void,
): FileZone {
  return {
    files: selection.files,
    error: selection.error,
    atLimit: isAtLimit(selection, maxFiles),
    add: (list) => store(addFiles(selection, list, maxFiles)),
    remove: (index) => store(removeFile(selection, index, maxFiles)),
    clear: () => store(EMPTY_SELECTION),
  };
}
