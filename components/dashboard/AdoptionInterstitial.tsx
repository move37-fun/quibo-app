import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { AdoptableCase } from "@/lib/live-questions/adopt";

// Pin the timezone so server (UTC) and any client render agree — UK product,
// London — mirrors lib/admin/format-cell.tsx's dateFmt. Month + year only
// ("captured June 2026"): a masked case has no day-level detail to justify
// more precision, and the exact day is not something this screen needs to
// prove.
const capturedFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  month: "long",
  year: "numeric",
});

/**
 * Describe an `AdoptableCase` using ONLY the fields it actually carries
 * (`maskedName`, `taxYear`, `capturedAt`) — there is no trade/occupation
 * column on `leads`, so nothing here invents one.
 */
function describeCase(adoptableCase: AdoptableCase): string {
  const captured = capturedFmt.format(new Date(adoptableCase.capturedAt));
  return adoptableCase.taxYear
    ? `${adoptableCase.maskedName}, tax year ${adoptableCase.taxYear}, captured ${captured}`
    : `${adoptableCase.maskedName}, captured ${captured}`;
}

export interface AdoptionInterstitialProps {
  /**
   * Every `leads` row this signed-in email matched — never empty. `page.tsx`
   * handles the zero-match case with its own explanatory panel, not this
   * component.
   */
  cases: readonly AdoptableCase[];
}

/**
 * First-adoption confirmation (`cases.length === 1`, "is this you?") or a
 * case picker (several matches, "which of these is you?"). One component for
 * both because the UI differs only in heading/singular-vs-plural, not in
 * kind — see `maskName` in lib/live-questions/adopt.ts for why the name is
 * already masked before it ever reaches this component.
 *
 * Selecting a case is a plain navigation to `?case=<leadId>`, NOT a write —
 * there is no adoption-persistence table yet. `page.tsx` re-checks the
 * selected id against this SAME `cases` list server-side before rendering
 * anything for it, so a link here can never be widened into a way to view a
 * case that wasn't already in this list.
 */
export function AdoptionInterstitial({ cases }: AdoptionInterstitialProps) {
  if (cases.length === 1) {
    const [only] = cases;
    return (
      <Card>
        <CardHeader>
          <CardTitle>Is this you?</CardTitle>
          <CardDescription>
            We found a case for {describeCase(only)}.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Button render={<Link href={`/dashboard?case=${only.leadId}`} />}>
            Yes, this is me
          </Button>
          <p className="text-xs text-muted-foreground">
            Not you? Get in touch and we&apos;ll sort it out.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Which of these is you?</CardTitle>
        <CardDescription>
          We found more than one case for this email address.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {cases.map((adoptableCase) => (
          <Button
            key={adoptableCase.leadId}
            variant="outline"
            className="h-auto justify-start py-2 text-left"
            render={<Link href={`/dashboard?case=${adoptableCase.leadId}`} />}
          >
            {describeCase(adoptableCase)}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}
