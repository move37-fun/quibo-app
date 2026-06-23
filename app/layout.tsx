import type { Metadata, Viewport } from "next";
import { Nunito } from "next/font/google";
import { THEME_COLOR } from "@/config/theme";
import "./globals.css";

const nunito = Nunito({
  subsets: ["latin"],
  variable: "--font-nunito",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Quibo — CIS tax refund calculators for tradespeople",
  description:
    "Free, conservative estimate of the CIS tax refund you're owed. Flat fee, never a cut. Built for UK subcontractors.",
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
      <body>{children}</body>
    </html>
  );
}
