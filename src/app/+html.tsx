/**
 * Custom root HTML document for web static export.
 * Only used when building for web; defines the initial <head> so crawlers
 * (WhatsApp, OG checkers, etc.) see OG meta tags without executing JS.
 * See: https://docs.expo.dev/router/reference/static-rendering/
 *
 * URL constants are inlined here (mirroring src/constants/app.ts) to avoid
 * duplicate identifier errors when this file is bundled with _layout.tsx.
 */
import { ScrollViewStyleReset } from "expo-router/html";
import type { PropsWithChildren } from "react";

const BASE_URL =
  (typeof process !== "undefined" && process.env?.EXPO_PUBLIC_APP_URL) ||
  "https://taxback.app";
const OG_IMAGE_URL = `${BASE_URL}/og.png`;

const DEFAULT_DESCRIPTION =
  "Tax Back is a cross-platform Expo template with auth, settings, i18n, and Material Design 3 components.";
const FB_APP_ID =
  typeof process !== "undefined" ? process.env?.EXPO_PUBLIC_FB_APP_ID : "";

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, shrink-to-fit=no"
        />
        <title>Tax Back</title>
        <meta name="description" content={DEFAULT_DESCRIPTION} />
        <meta property="og:title" content="Tax Back" />
        <meta property="og:description" content={DEFAULT_DESCRIPTION} />
        <meta property="og:image" content={OG_IMAGE_URL} />
        <meta property="og:url" content={BASE_URL} />
        <meta property="og:type" content="website" />
        {FB_APP_ID ? <meta property="fb:app_id" content={FB_APP_ID} /> : null}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Tax Back" />
        <meta name="twitter:description" content={DEFAULT_DESCRIPTION} />
        <meta name="twitter:image" content={OG_IMAGE_URL} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              name: "Tax Back",
              description: DEFAULT_DESCRIPTION,
              applicationCategory: "DeveloperApplication",
              operatingSystem: "iOS, Android",
              url: BASE_URL,
              offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
            }),
          }}
        />
        <ScrollViewStyleReset />
      </head>
      <body>{children}</body>
    </html>
  );
}
