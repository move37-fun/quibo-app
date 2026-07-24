import { Button, Section, Text } from "@react-email/components";
import {
  bodyTextStyle,
  mutedNoteStyle,
  primaryButtonStyle,
  QuiboEmailLayout,
} from "./components/QuiboEmailLayout";

// Sent when an admin invites another staff member. {{ .ConfirmationURL }} is the
// single-use accept link Supabase substitutes server-side (kept verbatim).
export default function Invite() {
  return (
    <QuiboEmailLayout
      preview="You've been invited to the Quibo admin dashboard"
      heading="You've been invited"
    >
      <Text style={bodyTextStyle}>
        You've been invited to the Quibo admin dashboard. Accept the invitation
        to set up your access.
      </Text>
      <Section style={{ textAlign: "center", margin: "24px 0" }}>
        <Button href="{{ .ConfirmationURL }}" style={primaryButtonStyle}>
          Accept invitation
        </Button>
      </Section>
      <Text style={mutedNoteStyle}>
        If you weren't expecting this, you can safely ignore this email.
      </Text>
    </QuiboEmailLayout>
  );
}
