"use client";

/**
 * "Your return is ready — how do you want to file?" (client island).
 *
 * Shown once POST /api/prepared-return has VALIDATED and prepared the return, never before.
 * That ordering is the point: the route is the authoritative gate, so a choice screen rendered
 * ahead of the server's answer would offer two routes for a return the server then refuses (a
 * blocking TR2 answer, turnover at or above the short-form limit, a net loss).
 *
 * The two deadlines are the whole reason this screen exists — paper closes on 31 October,
 * online runs to 31 January — so each card carries its own.
 *
 * PRESENTATIONAL ONLY: it holds no figures, makes no request, and never sees the personal
 * details. The parent owns both actions.
 */

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";

export function FilingRouteChoice({
  taxYear,
  onFileOnline,
  onDownloadPdf,
  downloading,
  error,
  onBack,
}: {
  taxYear: string;
  /** Show the box-by-box handover. No request — the rows are already loaded. */
  onFileOnline: () => void;
  /** Re-POST with `?format=pdf` and download it. */
  onDownloadPdf: () => void;
  downloading: boolean;
  /** A failed PDF download. Shown without disabling the online route — the two routes fail independently. */
  error: string | null;
  /**
   * Return to the prepare-return form. Optional so a caller without a way back (there
   * isn't one today) can render this screen unchanged. A subbie who spots a mistake in
   * their UTR/NI/address has no other route back to it — a reload lands them on the
   * declaration gate instead (`clampStep` never restores `prepare_return`), which would
   * make them re-confirm the declaration and re-type every field.
   */
  onBack?: () => void;
}) {
  return (
    <div>
      <div className="text-center">
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
          ✅
        </span>
        <h2 className="mt-4 text-2xl font-bold">
          Your {taxYear} return is ready
        </h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Two ways to get it to HMRC. Either way you check it and you file it —
          we don&apos;t file on your behalf.
        </p>
      </div>

      <ul className="mt-6 grid gap-3">
        {/* Online first: it is the later deadline and the one most subbies can still meet. */}
        <Item render={<li />} variant="outline" className="rounded-2xl p-4">
          <ItemContent className="gap-1">
            <ItemTitle className="text-sm font-bold">
              File it online yourself
            </ItemTitle>
            <ItemDescription className="text-xs">
              We show you every figure and which box it goes in. You type them
              into your own HMRC account. Deadline <strong>31 January</strong>.
            </ItemDescription>
          </ItemContent>
          <ItemFooter>
            <Button type="button" size="block" onClick={onFileOnline}>
              Show me my figures
            </Button>
          </ItemFooter>
        </Item>

        <Item render={<li />} variant="outline" className="rounded-2xl p-4">
          <ItemContent className="gap-1">
            <ItemTitle className="text-sm font-bold">
              Print it and post it
            </ItemTitle>
            <ItemDescription className="text-xs">
              We fill in the official SA100 and SA103S for you to check, sign
              and post. Deadline <strong>31 October</strong>.
            </ItemDescription>
          </ItemContent>
          <ItemFooter className="flex-col items-stretch gap-2">
            <Button
              type="button"
              variant="outline"
              size="block"
              onClick={onDownloadPdf}
              disabled={downloading}
            >
              {downloading ? <Spinner /> : "Download my return (PDF)"}
            </Button>
            {error && <FieldError className="font-medium">{error}</FieldError>}
          </ItemFooter>
        </Item>
      </ul>

      {/* Same subtle-link/block shape as the "Back" control everywhere else in
          components/file-help/ (see OnlineHandover.tsx, HmrcBoxGuide.tsx). */}
      {onBack && (
        <Button
          type="button"
          variant="subtle-link"
          size="block"
          onClick={onBack}
          className="mt-3"
        >
          Back
        </Button>
      )}
    </div>
  );
}
