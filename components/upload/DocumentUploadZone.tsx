import { type ReactNode, useId } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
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
  variant = "section",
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
  /** Match ordinary form fields when this upload sits beside inputs. */
  variant?: "section" | "field";
}) {
  const id = useId();
  const content = (
    <>
      <FileDropzone
        id={id}
        multiple
        accept={accept}
        aria-label={label}
        aria-describedby={`${id}-description${error ? ` ${id}-error` : ""}`}
        aria-invalid={error ? true : undefined}
        prompt={prompt}
        disabled={disabled}
        className={variant === "section" ? "mt-3" : undefined}
        onFiles={onFiles}
      />
      {error && (
        <FieldError
          id={`${id}-error`}
          className={variant === "section" ? "mt-2" : undefined}
        >
          {error}
        </FieldError>
      )}
      <SelectedFiles
        files={files}
        maxFiles={maxFiles}
        onRemove={onRemove}
        onClear={onClear}
      />
      {footer}
    </>
  );

  if (variant === "field") {
    return (
      <Field data-disabled={disabled || undefined} data-invalid={!!error}>
        <FieldLabel htmlFor={id}>
          {label}{" "}
          <span className="text-muted-foreground font-normal">
            ({optional ? "optional" : "required"})
          </span>
        </FieldLabel>
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
        {content}
      </Field>
    );
  }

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
      <p
        id={`${id}-description`}
        className="text-muted-foreground mt-1 text-sm"
      >
        {description}
      </p>
      {content}
    </fieldset>
  );
}
