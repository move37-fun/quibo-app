"use client";

/**
 * The drop target that replaced the stock `<Input type="file">` on EVERY upload door in
 * the product. Rich, 2026-09-08: the browser's own file button is "much less user
 * friendly, and design-wise it looks worse" than a dropzone.
 *
 * All four doors: the calculator journey's CIS step (page 4) and its bank and
 * credit-card zones (page 5), plus the identity-bearing tokenised submission at
 * `/upload/[token]`. There is no longer a stock file input anywhere in `app/` or
 * `components/` — a `grep 'type="file"'` returns this file and the tests, and nothing
 * else. Adding a new upload surface means reaching for this component, not the raw
 * input; if you find yourself writing `<Input type="file">` again, that is the signal
 * something here does not fit, and the fix is to widen this rather than fork it.
 *
 * IT IS A CONTROL, NOT A FORM. It owns exactly one thing — turning a drag-and-drop or a
 * picker choice into a `FileList` — and hands that straight to the caller's
 * `useSelectedFiles` instance. Every rule about what may be attached (the MIME set, the
 * per-file and total size ceilings, the dedupe key, the per-flow file cap) stays where it
 * already lived, in lib/uploads/use-selected-files.ts and lib/uploads/files.ts. That is
 * deliberate: a dropped file and a picked file MUST be judged identically, and the only
 * way to guarantee that is for this component to know none of the rules. A dropped
 * `.docx` therefore surfaces the same "Files must be a PDF." the picker
 * always gave — `accept` below filters the picker dialog only, as it always did, and has
 * never applied to a drop in any browser.
 *
 * WHY A LABEL WRAPPING A REAL INPUT, and not a div with an onClick. A real
 * `<input type="file">` is what makes this keyboard-operable and announce as a file
 * upload with no ARIA of our own; a wrapping `<label>` is the only reliable way to make
 * the whole box open the picker (clicking the empty part of a stretched, transparent
 * file input does nothing in some browsers). The input is `sr-only`, NOT `hidden`, so it
 * can still take focus — the focus ring is drawn on the box via `has-[:focus-visible]`.
 *
 * Two consequences worth knowing before editing:
 *   - The visual block is `aria-hidden`. Without it the input would take its accessible
 *     name from BOTH labels — the caller's FormLabel and this box's prompt — and
 *     announce as one long run-on. The prompt duplicates the FormLabel on purpose, so
 *     hiding it loses a sighted-only flourish and nothing else.
 *   - Unknown props are spread onto the INPUT, not the box. FormControl clones this
 *     component with `id`, `aria-describedby` and `aria-invalid`, and the `id` has to
 *     land on the input or the caller's `<FormLabel htmlFor>` — and every
 *     `getByLabelText` in the upload tests — stops resolving to a control.
 */

import { CloudUpload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function FileDropzone({
  onFiles,
  prompt,
  className,
  disabled = false,
  variant = "dropzone",
  buttonText,
  ...inputProps
}: {
  /** Hand the chosen or dropped files to the caller's selection hook. Never replaces. */
  onFiles: (files: FileList | null) => void;
  /**
   * What this box collects, e.g. "Add your CIS statements". Required rather than
   * defaulted because it is the ONE thing that differs between the three zones, and a
   * shared default would let two of them silently name the wrong document.
   */
  prompt: string;
  /** Compact replacement action, backed by the same native picker. */
  variant?: "dropzone" | "button";
  /** Short visual label; the full prompt remains the accessible button name. */
  buttonText?: string;
} & Omit<React.ComponentProps<"input">, "onChange" | "type">) {
  const picker = React.useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = React.useState(false);

  /** Drag state, but only for a drag carrying files — not a text selection or a link. */
  function onDragOver(event: React.DragEvent<HTMLLabelElement>) {
    if (disabled) return;
    // Required: without preventDefault on dragover the browser treats the box as an
    // invalid drop target and never fires drop at all.
    event.preventDefault();
    setDragging(true);
  }

  function onDragLeave(event: React.DragEvent<HTMLLabelElement>) {
    // dragleave also fires when the pointer crosses onto a CHILD of the box, which
    // would flicker the highlight off mid-drag. Only a leave that lands outside the
    // box counts; relatedTarget is null when the drag leaves the window entirely.
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDragging(false);
  }

  function onDrop(event: React.DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    // At the cap the picker is disabled, so a drop must be refused too — otherwise
    // drag-and-drop would be a way round the one limit the box is meant to show.
    if (disabled) return;
    onFiles(event.dataTransfer.files);
  }

  if (variant === "button") {
    return (
      <div className={className}>
        <input
          {...inputProps}
          ref={picker}
          tabIndex={-1}
          type="file"
          className="sr-only"
          disabled={disabled}
          onChange={(event) => {
            onFiles(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={prompt}
          className="h-auto min-h-8 max-w-full whitespace-normal break-words py-1 text-left"
          onClick={() => picker.current?.click()}
        >
          {buttonText ?? prompt}
        </Button>
      </div>
    );
  }

  return (
    <label
      data-slot="file-dropzone"
      data-dragging={dragging || undefined}
      data-disabled={disabled || undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input bg-muted/30 px-4 py-7 text-center transition-colors",
        "hover:border-primary/40 hover:bg-muted/60",
        // The ring lives here because the input that actually holds focus is sr-only.
        "has-[:focus-visible]:border-ring has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
        "data-dragging:border-primary data-dragging:bg-primary/5",
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
    >
      <input
        type="file"
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          onFiles(event.target.files);
          // Clear the native value so the SAME file can be picked again after being
          // removed; otherwise the input still holds it, change never fires, and
          // re-adding looks broken. Carried over from the inputs this replaced.
          event.target.value = "";
        }}
        {...inputProps}
      />
      <div aria-hidden className="flex flex-col items-center gap-2">
        <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
          <CloudUpload className="size-5" />
        </span>
        <span className="text-sm font-medium">{prompt}</span>
        {/* Leads with the action that works EVERYWHERE. Most subbies are on a phone,
            where there is no drag to speak of, so "drop them here" first would open
            with an instruction the majority of users cannot follow. */}
        <span className="text-muted-foreground text-xs">
          Choose from your device, or drop them here
        </span>
      </div>
    </label>
  );
}
