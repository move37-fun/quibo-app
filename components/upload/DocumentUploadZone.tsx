import type { ReactNode } from "react";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { SelectedFiles } from "@/components/upload/SelectedFiles";

/** Presentational lane inside the consolidated document card. */
export function DocumentUploadZone({
  label,
  description,
  prompt,
  optional,
  files,
  error,
  maxFiles,
  disabled,
  accept,
  onFiles,
  onRemove,
  onClear,
  footer,
  showDivider = true,
  legendAction,
}: {
  label: string;
  description: string;
  prompt: string;
  optional: boolean;
  files: readonly File[];
  error: string | null;
  maxFiles: number;
  disabled: boolean;
  accept: string;
  onFiles: (files: FileList | null) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
  footer?: ReactNode;
  showDivider?: boolean;
  legendAction?: ReactNode;
}) {
  return (
    <fieldset
      className={
        showDivider
          ? "border-border border-t pt-5 first:border-t-0 first:pt-0"
          : "pt-5 first:pt-0"
      }
    >
      <legend className="flex w-full items-center justify-between gap-2 text-base font-semibold">
        <span>
          {label}{" "}
          <span className="text-muted-foreground font-normal">
            ({optional ? "Optional" : "Required"})
          </span>
        </span>
        {legendAction}
      </legend>
      <p className="text-muted-foreground mt-1 text-sm">{description}</p>
      <FileDropzone
        multiple
        accept={accept}
        aria-label={label}
        prompt={prompt}
        disabled={disabled}
        className="mt-3"
        onFiles={onFiles}
      />
      {error && (
        <p className="text-destructive mt-2 text-sm font-medium" role="alert">
          {error}
        </p>
      )}
      <SelectedFiles
        files={files}
        maxFiles={maxFiles}
        onRemove={onRemove}
        onClear={onClear}
      />
      {footer}
    </fieldset>
  );
}
