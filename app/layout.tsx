import type { Metadata, Viewport } from "next";
import { Nunito } from "next/font/google";
import { CookieConsent } from "@/components/blocks/cookie-consent";
import { MetaPixel } from "@/components/consent/MetaPixel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { THEME_COLOR } from "@/config/theme";
import { CookieConsentProvider } from "@/lib/consent/context";
import "./globals.css";

const nunito = Nunito({
  subsets: ["latin"],
  variable: "--font-nunito",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Quibo: CIS tax refund calculators for tradespeople",
  description:
    "Free, conservative estimate of the CIS tax refund you're owed. Fixed £99 fee. Built for UK subcontractors.",
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en-GB" className={nunito.variable}>
      <body>
        <CookieConsentProvider>
          {/* Apply the shared zero-delay tooltip timing across every route. */}
          <TooltipProvider>{children}</TooltipProvider>
          <MetaPixel />
          <CookieConsent />
        </CookieConsentProvider>
      </body>
    </html>
  );
}
