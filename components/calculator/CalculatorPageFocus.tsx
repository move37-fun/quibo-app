"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import type { Step } from "@/lib/calculator/steps";

const CalculatorStepContext = createContext<((step: Step) => void) | null>(
  null,
);
const FocusedPageContext = createContext(false);

export function CalculatorPageFocus({ children }: { children: ReactNode }) {
  const [step, setStep] = useState<Step>("input");

  return (
    <CalculatorStepContext.Provider value={setStep}>
      <FocusedPageContext.Provider
        value={step === "result" || step === "capture"}
      >
        {children}
      </FocusedPageContext.Provider>
    </CalculatorStepContext.Provider>
  );
}

export function LandingContent({ children }: { children: ReactNode }) {
  return useContext(FocusedPageContext) ? null : children;
}

export function useCalculatorPageStep() {
  return useContext(CalculatorStepContext);
}
