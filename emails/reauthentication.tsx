import { Section, Text } from "@react-email/components";
import {
  bodyTextStyle,
  codeBlockStyle,
  mutedNoteStyle,
  QuiboEmailLayout,
} from "./components/QuiboEmailLayout";

// Sent for reauthentication (verifying identity before a sensitive action). Unlike the
// link-based templates this shows a short-lived OTP code, {{ .Token }}, which the user
// types back in — so there's no button. {{ .Token }} sits in text, so it must be a JSX
// string literal to survive as the literal placeholder.
export default function Reauthentication() {
  return (
    <QuiboEmailLayout
      preview="Your Quibo verification code"
      heading="Your verification code"
    >
      <Text style={bodyTextStyle}>
        Use the code below to verify your identity. It expires shortly.
      </Text>
      <Section style={{ textAlign: "center" }}>
        <Text style={codeBlockStyle}>{"{{ .Token }}"}</Text>
      </Section>
      <Text style={mutedNoteStyle}>
        If you didn't request this, you can safely ignore this email.
      </Text>
    </QuiboEmailLayout>
  );
}
