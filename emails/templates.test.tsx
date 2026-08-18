import { render } from "@react-email/render";
import { describe, expect, it } from "vitest";
import { QuiboEmailLayout } from "./components/QuiboEmailLayout";
import Confirmation from "./confirmation";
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
  {
    name: "confirmation",
    Component: Confirmation,
    placeholder: "{{ .ConfirmationURL }}",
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

// The footer is shared by every template, and its default wording asserts an
// existing account. That is true for the four sign-in-shaped emails and false
// for a first-time signup, so the layout takes an override. The default is
// pinned here because changing it would silently rewrite four committed HTML
// files (see the render-drift check in Task 3).
describe("QuiboEmailLayout footer", () => {
  it("keeps the sign-in wording when no override is given", async () => {
    const html = await render(
      <QuiboEmailLayout preview="Preview" heading="Heading">
        <span>Body</span>
      </QuiboEmailLayout>,
    );
    expect(html).toContain(
      "You received this because a sign-in was requested for your Quibo account.",
    );
  });

  it("renders a caller-supplied footer note instead of the default", async () => {
    const html = await render(
      <QuiboEmailLayout
        preview="Preview"
        heading="Heading"
        footerNote="A different reason entirely."
      >
        <span>Body</span>
      </QuiboEmailLayout>,
    );
    expect(html).toContain("A different reason entirely.");
    expect(html).not.toContain("a sign-in was requested");
  });
});

// This email is the only one that reaches a reader with no Quibo account, so
// the two things that make it different from its four siblings are pinned here.
describe("confirmation email", () => {
  it("never claims an account that does not exist yet", async () => {
    const html = await render(<Confirmation />);
    expect(html).not.toContain("a sign-in was requested");
    expect(html).toContain("used to sign up for Quibo");
  });

  // The deliverability half of the fix. Measured 17 Aug 2026, the stock email
  // carried 123 characters of visible text around a single link and Outlook
  // scored it SCL 5 on content alone. The link must therefore also appear as
  // readable text, not only as a button href.
  it("shows the link as visible text as well as a button", async () => {
    const html = await render(<Confirmation />);
    const occurrences = html.split("{{ .ConfirmationURL }}").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });

  it("carries substantially more visible text than the stock email's 123 characters", async () => {
    const html = await render(<Confirmation />);
    const visible = html
      .replace(/<[^>]*>/g, " ")
      .replace(/[​-‍﻿]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    expect(visible.length).toBeGreaterThan(300);
  });
});
