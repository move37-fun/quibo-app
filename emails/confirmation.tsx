import { Button, Section, Text } from "@react-email/components";
import {
  bodyTextStyle,
  mutedNoteStyle,
  primaryButtonStyle,
  QuiboEmailLayout,
} from "./components/QuiboEmailLayout";

// Long confirmation URLs overflow a 600px card on mobile, so the visible
// paste-me copy of the link wraps mid-token. Local to this template — it is the
// only one that prints a URL as body text.
const linkFallbackStyle = {
  ...mutedNoteStyle,
  margin: "8px 0 0",
  wordBreak: "break-all",
} as const;

/**
 * Sent when someone signs up through app/signup/page.tsx. Supabase substitutes
 * {{ .ConfirmationURL }} server-side, so the literal survives rendering verbatim.
 *
 * Written for a FIRST-TIME reader. Unlike magic-link.tsx ("Follow the link below to
 * sign in"), this person has no Quibo account yet, so nothing here may refer to
 * "your account" or to signing back in — including the shared footer, which is
 * overridden via footerNote.
 *
 * Deliberately wordier than its four siblings. Measured 17 Aug 2026, the stock
 * Supabase confirmation carried 123 characters of visible text around a single link,
 * and Outlook junked it on content (SCL 5) with SPF, DKIM, DMARC and compauth all
 * passing. Supabase sends one text/html part and no text/plain alternative, which is
 * the other half of that signature and is NOT fixable here — see the design doc.
 * Raising the text-to-link ratio and naming the destination in visible text is the
 * half a template can fix, so the extra copy is load-bearing, not decoration.
 */
export default function Confirmation() {
  return (
    <QuiboEmailLayout
      preview="Confirm your email and we'll get your CIS refund moving."
      heading="Confirm your email address"
      footerNote="You received this because this email address was used to sign up for Quibo."
    >
      <Text style={bodyTextStyle}>
        Thanks for signing up to Quibo. We help UK construction subcontractors
        claim back the CIS tax that's been deducted from their pay.
      </Text>
      <Text style={bodyTextStyle}>
        Confirm your email address below and you can carry straight on with your
        claim.
      </Text>
      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Button href="{{ .ConfirmationURL }}" style={primaryButtonStyle}>
          Confirm my email address
        </Button>
      </Section>
      <Text style={mutedNoteStyle}>
        This link expires shortly and can only be used once. If the button
        doesn't work, copy and paste this into your browser on the device you
        signed up on:
      </Text>
      <Text style={linkFallbackStyle}>{"{{ .ConfirmationURL }}"}</Text>
      <Text style={{ ...mutedNoteStyle, margin: "16px 0 0" }}>
        If you didn't sign up to Quibo, you can safely ignore this email — the
        address won't be confirmed and nobody can sign in with it.
      </Text>
    </QuiboEmailLayout>
  );
}
