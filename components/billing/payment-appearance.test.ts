// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { paymentAppearance } from "./payment-appearance";

afterEach(() => {
  document.head.innerHTML = "";
  document.documentElement.removeAttribute("style");
  vi.unstubAllGlobals();
});

function installFont() {
  const sheet = document.createElement("style");
  sheet.textContent = `@font-face {
    font-family: Nunito;
    src: url("/fonts/nunito.woff2") format("woff2");
    font-weight: 200 1000;
  }`;
  document.head.append(sheet);
  // jsdom parses font-face rules but does not expose the browser constructor.
  const rule = sheet.sheet?.cssRules[0] as CSSFontFaceRule;
  vi.stubGlobal("CSSFontFaceRule", rule.constructor);
  // jsdom's style declaration drops font descriptors such as src.
  vi.spyOn(rule.style, "getPropertyValue").mockImplementation((name) => {
    return (
      {
        "font-family": "Nunito",
        src: 'url("/fonts/nunito.woff2")',
        "font-weight": "200 1000",
      }[name] ?? ""
    );
  });
  document.documentElement.style.setProperty("--font-nunito", '"Nunito"');
}

it("embeds the app's self-hosted font for Stripe on an HTTP development origin", async () => {
  installFont();
  const fetchFont = vi.fn().mockResolvedValue({
    ok: true,
    blob: async () => new Blob(["test font"], { type: "font/woff2" }),
  });
  vi.stubGlobal("fetch", fetchFont);
  const result = await paymentAppearance();
  expect(fetchFont).toHaveBeenCalledWith(
    new URL("/fonts/nunito.woff2", location.href).href,
  );
  expect(result.fonts).toHaveLength(1);
  expect(result.fonts?.[0]).toMatchObject({
    family: "Nunito",
    src: expect.stringMatching(/^url\("data:font\/woff2;base64,/),
  });
});

it("keeps card entry available with fallback typography if a font cannot load", async () => {
  installFont();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
  const result = await paymentAppearance();
  expect(result.fonts).toEqual([]);
  expect(result.appearance?.variables?.fontFamily).toContain("system-ui");
});
