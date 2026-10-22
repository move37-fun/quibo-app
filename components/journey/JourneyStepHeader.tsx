import type { ReactNode } from "react";
import { JourneyHeader } from "@/components/journey/JourneyHeader";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Badge } from "@/components/ui/badge";
import type { JourneyHeaderModel } from "@/lib/journey/header";
import type { JourneyRailModel } from "@/lib/journey/stations";

/** Shared greeting, step introduction, and progress rail for token journey pages. */
export function JourneyStepHeader({
  header,
  stations,
  step,
  title,
  description,
  detail,
  actions,
}: {
  header: JourneyHeaderModel | null;
  stations: JourneyRailModel[] | null;
  step?: string;
  title: string;
  description?: string;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      {header ? <JourneyHeader {...header} /> : null}

      <header className="relative pb-8 text-center sm:pb-10">
        {step ? (
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            {step}
          </Badge>
        ) : null}
        <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
          {title}
        </h1>
        {description ? (
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            {description}
          </p>
        ) : null}
        {detail ? (
          <div className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm">
            {detail}
          </div>
        ) : null}
        {actions ? (
          <div className="mx-auto mt-4 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-6">
            {actions}
          </div>
        ) : null}
      </header>

      {stations ? (
        <div className="mb-10">
          <JourneyRail stations={stations} />
        </div>
      ) : null}
    </>
  );
}
