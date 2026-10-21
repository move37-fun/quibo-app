import { notFound } from "next/navigation";
import { SupportDialog } from "@/components/contact/SupportDialog";
import { JourneyStepHeader } from "@/components/journey/JourneyStepHeader";
import { JourneyVideoTrigger } from "@/components/journey/JourneyVideo";
import { JOURNEY_PAGE_SHELL } from "@/components/journey/shell";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { OnlineFilingWalkthrough } from "@/components/upload/OnlineFilingWalkthrough";
import { onlineHandoverFrom } from "@/lib/filing/online-handover";
import { preparePaidReturn } from "@/lib/filing/paid-return";
import { journeyStationsFrom } from "@/lib/journey/stations";
import { cn } from "@/lib/utils";
import { demoLossSnapshot, demoRevisedSnapshot, demoSnapshot } from "./fixture";
import { ReturnPreviewFixture } from "./preview";

export const dynamic = "force-dynamic";

/** Local-only fixture. Never available in a production or staging build. */
export default async function ReturnPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    revisionMode?: string;
    profile?: string;
    revision?: string;
    lostResponse?: string;
    guide?: string;
  }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const query = await searchParams;
  const mode = query.revision ? "published" : query.revisionMode;
  const revisionMode =
    mode === "original" ||
    mode === "draft" ||
    mode === "filed" ||
    mode === "published"
      ? mode
      : undefined;
  const guideHandover =
    query.guide === "original" ||
    query.guide === "amendment" ||
    query.guide === "loss"
      ? onlineHandoverFrom(
          preparePaidReturn(
            query.guide === "amendment"
              ? demoRevisedSnapshot
              : query.guide === "loss"
                ? demoLossSnapshot
                : demoSnapshot,
            { delivery: "online" },
          ),
        )
      : null;
  return (
    <main className="relative min-h-dvh overflow-hidden">
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />
      <Navbar />
      <section className={cn(JOURNEY_PAGE_SHELL, "pt-8 sm:pt-12")}>
        {/* Match the production Form introduction and progress without case data. */}
        <JourneyStepHeader
          header={null}
          stations={journeyStationsFrom({ kind: "no_lead" }, "form", {
            formReachable: true,
            stepped: true,
            here: "form",
          })}
          title="Your return"
          actions={
            <>
              <JourneyVideoTrigger />
              <SupportDialog entryPoint="step-header" />
            </>
          }
        />
        {guideHandover ? (
          <div className="mx-auto max-w-4xl space-y-6">
            <OnlineFilingWalkthrough
              handover={guideHandover}
              filed={query.guide === "amendment"}
            />
          </div>
        ) : (
          <ReturnPreviewFixture
            key={`${revisionMode ?? "payment"}:${query.revision ?? "original"}`}
            profile={
              query.profile === "gotenberg-v1" ? "gotenberg-v1" : "legacy-v1"
            }
            revisionMode={revisionMode}
            lostResponse={query.lostResponse === "true"}
          />
        )}
      </section>
      <Footer />
    </main>
  );
}
