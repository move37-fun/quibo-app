/**
 * TrueSheetProviderWrapper (Native)
 *
 * Wraps children with TrueSheetProvider so TrueSheet/BottomSheet work on iOS/Android.
 */
import { TrueSheetProvider } from "@lodev09/react-native-true-sheet";
import React from "react";

export function TrueSheetProviderWrapper({
  children,
}: {
  children: React.ReactNode;
}) {
  return <TrueSheetProvider>{children}</TrueSheetProvider>;
}
