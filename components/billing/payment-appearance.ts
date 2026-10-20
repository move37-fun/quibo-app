import type {
  CustomFontSource,
  StripeElementsOptions,
} from "@stripe/stripe-js";

/** Stripe's iframe cannot inherit our CSS variables or next/font faces. */
export async function paymentAppearance(): Promise<
  Pick<StripeElementsOptions, "fonts" | "appearance">
> {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const family = token("--font-nunito")
    .split(",")[0]
    .replaceAll(/["']/g, "")
    .trim();
  const fonts: CustomFontSource[] = [];
  // Reuse next/font's self-hosted files rather than request a third-party font.
  for (const sheet of document.styleSheets) {
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      if (
        rule.style.getPropertyValue("font-family").replaceAll(/["']/g, "") !==
        family
      )
        continue;
      fonts.push({
        family,
        src: rule.style
          .getPropertyValue("src")
          .replace(
            /url\(["']?([^"')]+)["']?\)/g,
            (_, url) =>
              `url("${new URL(url, sheet.href ?? location.href).href}")`,
          ),
        weight: rule.style.getPropertyValue("font-weight"),
        style: "normal",
        display: "swap",
        unicodeRange: rule.style.getPropertyValue("unicode-range"),
      });
    }
  }
  // Stripe accepts only HTTPS or data URLs, including on our HTTP dev server.
  // Embedding the same-origin font also avoids cross-origin font requests.
  const embedded = await Promise.allSettled(
    fonts.map(async (font) => {
      const url = /url\("([^"\n]+)"\)/.exec(font.src)?.[1];
      if (!url) throw new Error("Missing payment font URL");
      const response = await fetch(url);
      if (!response.ok) throw new Error("Could not load payment font");
      const blob = await response.blob();
      const src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(`url("${reader.result}")`);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      return { ...font, src };
    }),
  );
  const ring = token("--ring");
  return {
    // A font failure must never prevent secure card entry.
    fonts: embedded.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    ),
    appearance: {
      labels: "above",
      variables: {
        fontFamily: `${family ? `"${family}", ` : ""}ui-sans-serif, system-ui, sans-serif`,
        fontSizeBase: "16px",
        fontSizeSm: "14px",
        spacingUnit: "4px",
        borderRadius: "8px",
        colorPrimary: token("--primary"),
        colorBackground: token("--card"),
        colorText: token("--foreground"),
        colorTextSecondary: token("--muted-foreground"),
        colorTextPlaceholder: token("--muted-foreground"),
        colorDanger: token("--destructive"),
        colorIcon: token("--foreground"),
        colorIconTabSelected: token("--foreground"),
        accordionItemLabelSelectedColorText: token("--foreground"),
        inputBoxShadow: "none",
        inputColorBorder: token("--input"),
        inputFocusColorBorder: ring,
        inputFocusBoxShadow: `0 0 0 3px ${ring}80`,
        labelColorText: token("--foreground"),
        labelFontSize: "14px",
        labelFontWeight: "500",
        labelSpacing: "8px",
      },
      rules: {
        ".Input": { padding: "4px 10px" },
        ".Input:focus": { borderColor: ring, boxShadow: `0 0 0 3px ${ring}80` },
        ".TabIcon--selected": { color: token("--foreground") },
      },
    },
  };
}
