import { Button, Section, Text } from "@react-email/components";
import {
  bodyTextStyle,
  mutedNoteStyle,
  primaryButtonStyle,
  QuiboEmailLayout,
} from "./components/QuiboEmailLayout";

// Sent when a user changes their account email — the confirmation link goes to the
// NEW address. {{ .ConfirmationURL }} and {{ .NewEmail }} are substituted by Supabase.
// Note: {{ .NewEmail }} sits in text, so it must be a JSX string literal, otherwise
// the braces would be parsed as a JS expression.
export default function EmailChange() {
  return (
    <QuiboEmailLayout
      preview="Confirm your new Quibo email address"
      heading="Confirm your new email address"
    >
      <Text style={bodyTextStyle}>
        Follow the link below to confirm {"{{ .NewEmail }}"} as the new email
        address for your Quibo account.
      </Text>
      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Button href="{{ .ConfirmationURL }}" style={primaryButtonStyle}>
          Confirm new email
        </Button>
      </Section>
      <Text style={mutedNoteStyle}>
        If you didn't request this change, you can safely ignore this email.
      </Text>
    </QuiboEmailLayout>
  );
}
