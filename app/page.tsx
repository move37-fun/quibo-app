import type { Metadata } from "next";
import { CalculatorHome } from "@/components/site/CalculatorHome";
import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";
import { WaitlistLanding } from "@/components/waitlist/WaitlistLanding";
import { waitlistHomepageEnabled } from "@/config/waitlist";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (waitlistHomepageEnabled()) {
    const description =
      "Get a free CIS refund estimate and join the Quibo waitlist. Members get 50% off the launch price once pricing is announced. No payment at signup.";
    return {
      title: "Quibo waitlist | 50% off the future launch price",
      description,
      metadataBase: new URL("https://quibo.co.uk"),
      alternates: { canonical: "/" },
      openGraph: {
        title: "Quibo waitlist | Early access for CIS subcontractors",
        description,
        url: "https://quibo.co.uk/",
        type: "website",
      },
    };
  }
  return {
    title: "Quibo: claim back the CIS tax you overpaid",
    description: `Typical CIS refund ${TYPICAL_REFUND_RANGE}. Your contractor takes 20% off your pay before your tools, fuel and van are counted: an advance towards your tax, not your final bill. Check your free, conservative estimate in seconds.`,
  };
}

export default function Home() {
  return waitlistHomepageEnabled() ? <WaitlistLanding /> : <CalculatorHome />;
}
