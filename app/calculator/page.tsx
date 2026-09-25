import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalculatorHome } from "@/components/site/CalculatorHome";
import { waitlistOnlyMode } from "@/config/waitlist";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Quibo CIS refund calculator",
  robots: { index: false, follow: false },
};

export default function CalculatorPage() {
  if (waitlistOnlyMode()) notFound();
  return <CalculatorHome />;
}
