/**
 * Small hook for "upload N files" flows: show progress (current/total, optional fileName).
 * Pair with UploadProgressDialog for a consistent upload UX (e.g. place photos, bulk uploads).
 */
import { useCallback, useState } from "react";

export interface UploadProgressState {
  visible: boolean;
  current: number;
  total: number;
  fileName?: string;
}

const initialState: UploadProgressState = {
  visible: false,
  current: 0,
  total: 0,
  fileName: undefined,
};

export function useUploadProgress(): {
  state: UploadProgressState;
  /** Show dialog with current/total and optional file name. */
  show: (current: number, total: number, fileName?: string) => void;
  /** Update current (and optionally total/fileName) while visible. */
  update: (current: number, total?: number, fileName?: string) => void;
  /** Hide the dialog and reset. */
  hide: () => void;
} {
  const [state, setState] = useState<UploadProgressState>(initialState);

  const show = useCallback(
    (current: number, total: number, fileName?: string) => {
      setState({ visible: true, current, total, fileName });
    },
    [],
  );

  const update = useCallback(
    (current: number, total?: number, fileName?: string) => {
      setState((prev) => ({
        ...prev,
        current,
        ...(total !== undefined && { total }),
        ...(fileName !== undefined && { fileName }),
      }));
    },
    [],
  );

  const hide = useCallback(() => {
    setState(initialState);
  }, []);

  return { state, show, update, hide };
}
