/**
 * How far one lead got, for staff.
 *
 * ⚠️ "Opened, nothing sent" is the reason this card exists. Every other admin
 * surface shows artefacts, which prove completion and are blind to abandonment.
 */
import { Route } from "lucide-react";
import { SectionTitle } from "@/components/admin/SectionTitle";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type {
  LeadJourneyStation,
  StationProgress,
} from "@/lib/journey/lead-journey";
import { cn } from "@/lib/utils";

/** Staff-facing wording for each state. Not the customer rail's copy. */
const PROGRESS_COPY: Record<StationProgress, string> = {
  completed: "Done",
  reached: "Opened, nothing sent",
  not_reached: "Not reached",
  // The counts behind every station failed to read: we cannot tell completed
  // from reached from not_reached, so say so rather than guess.
  unknown: "Unknown",
};

const PROGRESS_TONE: Record<StationProgress, string> = {
  completed: "text-foreground",
  reached: "text-amber-600 dark:text-amber-500",
  not_reached: "text-muted-foreground",
  // Muted, like not_reached: neither claim ("done" nor "not reached") is one
  // we can stand behind here.
  unknown: "text-muted-foreground",
};

export function LeadJourneyCard({
  stations,
}: {
  stations: LeadJourneyStation[];
}) {
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <SectionTitle icon={Route}>Journey</SectionTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {stations.map((s) => (
          <div
            key={s.station}
            className="flex items-center justify-between gap-2 border-b border-border pb-1 text-sm last:border-0"
          >
            <span className="font-medium">{s.label}</span>
            <span className={cn("text-xs", PROGRESS_TONE[s.progress])}>
              {PROGRESS_COPY[s.progress]}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
