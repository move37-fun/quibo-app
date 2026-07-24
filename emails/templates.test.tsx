import { render } from "@react-email/render";
import { describe, expect, it } from "vitest";
import Invite from "./invite";
import MagicLink from "./magic-link";

// Contract each branded template must satisfy: the Supabase placeholder survives
// rendering, the brand amber + hosted logo are present, the forbidden gradient-only
// green never leaks in as an accent, and the output is a self-contained email doc.
const templates = [
  { name: "magic-link", Component: MagicLink },
  { name: "invite", Component: Invite },
] as const;

describe.each(templates)("$name email", ({ Component }) => {
  it("preserves the Supabase confirmation placeholder verbatim", async () => {
    const html = await render(<Component />);
    expect(html).toContain("{{ .ConfirmationURL }}");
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
