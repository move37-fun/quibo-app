import { Button, Section, Text } from "@react-email/components";
import {
  bodyTextStyle,
  mutedNoteStyle,
  primaryButtonStyle,
  QuiboEmailLayout,
} from "./components/QuiboEmailLayout";

// Supabase substitutes {{ .ConfirmationURL }} server-side — it must survive rendering
// verbatim (react-email leaves the literal string untouched). This is the only auth
// method for the admin dashboard, so the sign-in button is the primary action.
export default function MagicLink() {
  return (
    <QuiboEmailLayout
      preview="Your Quibo sign-in link"
      heading="Sign in to Quibo"
    >
      <Text style={bodyTextStyle}>
        Follow the link below to sign in. It expires shortly and can only be
        used once.
      </Text>
      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Button href="{{ .ConfirmationURL }}" style={primaryButtonStyle}>
          Sign in
        </Button>
      </Section>
      <Text style={mutedNoteStyle}>
        If you didn't request this, you can safely ignore this email.
      </Text>
    </QuiboEmailLayout>
  );
}
