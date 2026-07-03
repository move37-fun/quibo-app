import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// eslint-config-next (15.x) still ships legacy eslintrc-format configs
// (`{ extends: ['plugin:...'] }`), so we bridge them into flat config via
// FlatCompat — the setup create-next-app generates for Next 15 + ESLint 9.
const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // Restore the pre-rewrite intent (lost in the Expo→Next migration): no stray
      // console logging, but deliberate server-side error/warn logging is allowed.
      // console.info/log/debug stay flagged, so intentional dev-visibility logs keep
      // their narrow, commented eslint-disable.
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      ".open-next/**",
      "next-env.d.ts",
      // Generated — not hand-authored, so not linted.
      "cloudflare-env.d.ts",
      "lib/supabase/database.types.ts",
      // Self-contained throwaway sandbox (own package.json/lockfile); its
      // console output is the point — not part of the app's lint scope.
      "hmrc-sandbox-test/**",
    ],
  },
];

export default eslintConfig;
