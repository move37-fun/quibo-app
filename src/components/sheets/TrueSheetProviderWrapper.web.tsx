/**
 * TrueSheetProviderWrapper (Web)
 *
 * No-op wrapper for web builds. TrueSheet is native-only; on web we avoid
 * importing @lodev09/react-native-true-sheet so we don't pull in
 * @gorhom/bottom-sheet and break the web bundle.
 */
import React from "react";

export function TrueSheetProviderWrapper({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
