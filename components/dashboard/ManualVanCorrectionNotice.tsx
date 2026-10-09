import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FORM_COPY } from "@/lib/expense-form/copy";

export function ManualVanCorrectionNotice() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Check your added van costs</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>{FORM_COPY.manualVanCorrection}</p>
        <a
          className="text-primary-foreground bg-primary inline-flex min-h-9 items-center rounded-lg px-3 font-medium focus-visible:ring-3 focus-visible:ring-ring/50"
          href="#manual-costs"
        >
          Correct added van costs
        </a>
      </CardContent>
    </Card>
  );
}
