import { render } from "@react-email/render";
import { describe, expect, it } from "vitest";
import EmailChange from "./email-change";
import Invite from "./invite";
import MagicLink from "./magic-link";
import Reauthentication from "./reauthentication";

// Contract each branded template must satisfy: its Supabase placeholder survives
// rendering verbatim, the brand amber + hosted logo are present, the forbidden
// gradient-only green never leaks in as an accent, and the output is a self-contained
// email doc. Link-based templates carry {{ .ConfirmationURL }}; the reauthentication
// OTP email carries {{ .Token }} instead (and deliberately has no confirmation URL).
const templates = [
  {
    name: "magic-link",
    Component: MagicLink,
    placeholder: "{{ .ConfirmationURL }}",
  },
  { name: "invite", Component: Invite, placeholder: "{{ .ConfirmationURL }}" },
  {
    name: "email-change",
    Component: EmailChange,
    placeholder: "{{ .ConfirmationURL }}",
  },
  {
    name: "reauthentication",
    Component: Reauthentication,
    placeholder: "{{ .Token }}",
  },
] as const;

describe.each(templates)("$name email", ({ Component, placeholder }) => {
  it("preserves its Supabase placeholder verbatim", async () => {
    const html = await render(<Component />);
    expect(html).toContain(placeholder);
  });

  it("uses the brand amber and hosted logo, and never the forbidden green", async () => {
    const html = await render(<Component />);
    expect(html).toContain("#F7B135");
    expect(html).toContain("https://quibo.co.uk/brandmark-email.png");
    expect(html.toLowerCase()).not.toContain("#1d9e75");
  });

  it("is a self-contained HTML document within email width", async () => {
    const html = await render(<Component />);
    expect(html).toContain("<!DOCTYPE html");
    expect(html).toContain("max-width:600px");
  });
});

// The OTP email must not ship a confirmation link — it's a type-the-code flow.
it("reauthentication has no confirmation URL", async () => {
  const html = await render(<Reauthentication />);
  expect(html).not.toContain("{{ .ConfirmationURL }}");
});
