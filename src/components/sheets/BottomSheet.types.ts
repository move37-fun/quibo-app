/**
 * Shared types for BottomSheet (native and web implementations).
 */
import type React from "react";

export interface BottomSheetProps {
  visible: boolean;
  onRequestClose: () => void;
  /** Called when the sheet has fully dismissed (after close animation). */
  onDidDismiss?: () => void;
  /** Sheet content. */
  children: React.ReactNode;
  /** Optional title shown in the header (up to 2 lines). */
  title?: string;
  /** Optional subtitle shown in the header right below the title (e.g. full address). */
  subtitle?: string;
  /** Optional header content (e.g. close IconButton), shown top-right when provided. */
  headerRight?: React.ReactNode;
  /** Show native grabber (drag handle). Default true. */
  showDragHandle?: boolean;
  /** When false, sheet cannot be closed by drag or backdrop; user must use header actions. Default true. */
  dismissible?: boolean;
  /** Optional top padding for content area (default: spacing.sm). Use smaller value to tighten spacing below title. */
  contentPaddingTop?: number;
}
