/** Section 1 — Header. FIXED.
 *  Single logo, no nav — these pSEO landing pages are deliberately distraction-free. */

import Link from "next/link";

export function PageHeader() {
  return (
    <header className="relative mx-auto flex w-full max-w-3xl items-center px-5 py-5">
      <Link href="/" className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size static brand SVG; next/image adds no value and would need dangerouslyAllowSVG */}
        <img src="/brandmark.svg" alt="Quibo home" className="h-8 w-8" />
        <span className="text-lg font-bold tracking-tight">Quibo</span>
      </Link>
    </header>
  );
}
