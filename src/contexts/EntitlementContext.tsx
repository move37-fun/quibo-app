/**
 * Entitlement Context (payment-prep)
 *
 * Single source of truth for "can this user use feature X?" in the app.
 * Initial behavior: always grant access (no paywalls, no IAP, no API).
 * Use useEntitlement() for any future feature gate so we can plug in real
 * entitlement (from server/IAP) in one place later.
 */
import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useMemo,
} from "react";
import type { Entitlement as EntitlementType } from "../types/entitlement";

export type { EntitlementType as Entitlement };

export interface EntitlementContextType {
  /** Returns whether the user has access to the given feature. Currently always true. */
  hasAccessToFeature: (featureKey: string) => boolean;
  /** Optional entitlement summary for future use (e.g. "you have X"). Currently null. */
  entitlement: EntitlementType | null;
}

const EntitlementContext = createContext<EntitlementContextType | undefined>(
  undefined,
);

interface EntitlementProviderProps {
  children: ReactNode;
}

/**
 * Provider for entitlement state. Wrap the app (e.g. in _layout.tsx) so any
 * screen can use useEntitlement().
 */
export function EntitlementProvider({ children }: EntitlementProviderProps) {
  const hasAccessToFeature = useCallback((_featureKey: string) => {
    // No-op: grant access to every feature until we add real entitlement.
    return true;
  }, []);

  const value: EntitlementContextType = useMemo(
    () => ({
      hasAccessToFeature,
      entitlement: null,
    }),
    [hasAccessToFeature],
  );

  return (
    <EntitlementContext.Provider value={value}>
      {children}
    </EntitlementContext.Provider>
  );
}

export function useEntitlement(): EntitlementContextType {
  const context = useContext(EntitlementContext);
  if (context === undefined) {
    throw new Error("useEntitlement must be used within an EntitlementProvider");
  }
  return context;
}
