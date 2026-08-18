import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { ReactNode } from "react";

// Hosted PNG (see scripts/export-brandmark-png.mjs). Absolute URL — it MUST be live
// in production before these templates are pushed, since email clients fetch it at
// open time. SVG/data-URI are not used because Gmail strips them.
// ?v bump cache-busts Gmail's image proxy (it caches by URL); ?v=3 is the
// cream-background portrait logo (v2 was transparent, which Gmail composited to white).
const LOGO_URL = "https://quibo.co.uk/brandmark-email.png?v=3";

// The app uses a single font (Nunito, see app/layout.tsx). Email clients that block
// web fonts fall back down this stack. Hardcoded because CSS variables/Tailwind don't
// exist in email HTML — values mirror config/theme.ts / app/globals.css.
export const FONT_STACK =
  "'Nunito',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

// Reusable inline styles shared by the templates (DRY — brand hex mirror the design
// system: ink #201B13, muted #6C757D, amber #F7B135 with ink #2B1D00 text).
export const bodyTextStyle = {
  color: "#201B13",
  fontFamily: FONT_STACK,
  fontSize: "15px",
  lineHeight: "1.5",
  margin: "0 0 16px",
} as const;

export const mutedNoteStyle = {
  color: "#6C757D",
  fontFamily: FONT_STACK,
  fontSize: "13px",
  lineHeight: "1.5",
  margin: "0",
} as const;

export const primaryButtonStyle = {
  backgroundColor: "#F7B135",
  color: "#2B1D00",
  fontFamily: FONT_STACK,
  fontWeight: 700,
  fontSize: "15px",
  padding: "12px 28px",
  borderRadius: "999px",
  textDecoration: "none",
} as const;

// For OTP-code emails (reauthentication): a large, letter-spaced code on the muted
// panel fill (#F3EADD). Monospace so the digits are unambiguous. No button here —
// the user types the code, they don't click a link.
export const codeBlockStyle = {
  display: "block",
  textAlign: "center",
  fontFamily: "'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace",
  fontSize: "32px",
  fontWeight: 700,
  letterSpacing: "0.2em",
  color: "#201B13",
  backgroundColor: "#F3EADD",
  // Amber border keeps the OTP email on-brand (the single #F7B135 hue) without
  // tinting the code text, which stays ink for legibility.
  border: "2px solid #F7B135",
  borderRadius: "12px",
  padding: "16px 24px",
  margin: "24px 0",
} as const;

/**
 * Shared branded shell for Quibo auth emails: cream canvas, centered logo, a white
 * card holding the heading + body, and a muted footer. Light-only (the marketing/auth
 * surface is never dark). Templates pass their own heading, preview text, body, and
 * optional footer reason line (defaults to the sign-in wording).
 */
export function QuiboEmailLayout({
  preview,
  heading,
  children,
  // Why the reason line is a prop: the default asserts an existing account,
  // which is false for a first-time signup confirmation. Defaulted so the four
  // sign-in-shaped templates stay byte-identical and their committed HTML does
  // not churn.
  footerNote = "You received this because a sign-in was requested for your Quibo account.",
}: {
  preview: string;
  heading: string;
  children: ReactNode;
  footerNote?: string;
}) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: "#FFF8F3",
          margin: 0,
          padding: 0,
          fontFamily: FONT_STACK,
        }}
      >
        <Container
          style={{ maxWidth: "600px", margin: "0 auto", padding: "32px 16px" }}
        >
          <Section style={{ textAlign: "center", paddingBottom: "16px" }}>
            <Img
              src={LOGO_URL}
              width="45"
              height="48"
              alt="Quibo"
              style={{ margin: "0 auto" }}
            />
          </Section>
          <Section
            style={{
              backgroundColor: "#FFFFFF",
              border: "1px solid #E8DCCB",
              borderRadius: "16px",
              padding: "32px",
            }}
          >
            <Heading
              as="h1"
              style={{
                color: "#201B13",
                fontFamily: FONT_STACK,
                fontSize: "22px",
                fontWeight: 800,
                letterSpacing: "-0.02em",
                lineHeight: 1.1,
                margin: "0 0 16px",
              }}
            >
              {heading}
            </Heading>
            {children}
          </Section>
          <Text
            style={{
              color: "#5B6470",
              fontFamily: FONT_STACK,
              fontSize: "12px",
              lineHeight: 1.5,
              textAlign: "center",
              margin: "24px 0 0",
            }}
          >
            Quibo — CIS tax refunds for UK subcontractors.
            <br />
            {footerNote}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
