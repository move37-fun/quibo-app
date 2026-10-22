"use client";

import Image from "next/image";
import { useState } from "react";
import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { SA_ONLINE_FILING_DEADLINE } from "@/config/hmrc-boxes";
import { HMRC_LIVE_HIGHLIGHTS } from "@/config/hmrc-live-highlights";
import { ONLINE_AMENDMENT_STEPS } from "@/config/online-amendment-steps";
import { HMRC_ONLINE_FILING_URL } from "@/config/online-filing";
import { ONLINE_FILING_FIELDS } from "@/config/online-filing-fields";
import { ONLINE_FILING_STEPS } from "@/config/online-filing-steps";
import screenshots from "@/docs/evidence/hmrc-online-filing-screenshots.json";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import { AMENDMENT_GUIDANCE_URL } from "@/lib/return-revisions/filing-guidance";

/** Genuine HMRC examples are teaching references; financial entries always come from the saved handover. */
export function OnlineFilingWalkthrough({
  handover,
  filed = false,
}: {
  handover: OnlineHandover;
  filed?: boolean;
}) {
  const [showAmendment, setShowAmendment] = useState(false);
  const supportedYear = handover.taxYear.replace("-", "/") === "2025/26";
  return (
    <section
      className="space-y-5"
      data-slot="online-filing-guidance"
      aria-labelledby="walkthrough-title"
    >
      <h3 id="walkthrough-title" className="text-xl font-semibold">
        {filed
          ? "Update your filed return"
          : "File your return online, step by step"}
      </h3>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {filed
          ? "You have already filed this return. Use the revised figures in this guide to correct the existing return through HMRC’s amendment process. Updating Quibo does not amend your return with HMRC."
          : "Quibo does not submit your return. Follow this guide to complete the self-employment section with your saved figures, then check and submit the whole return yourself on HMRC’s website."}
      </p>
      <Button
        render={
          <a
            href={filed ? AMENDMENT_GUIDANCE_URL : HMRC_ONLINE_FILING_URL}
            target="_blank"
            rel="noopener noreferrer"
          />
        }
      >
        {filed ? "Amend your return with HMRC" : "File online with HMRC"}
        <span className="sr-only"> (opens in a new tab)</span>
      </Button>
      {filed ? (
        <AmendmentGuide handover={handover} />
      ) : !supportedYear ? (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed">
            These screenshots cover 2025/26. Your saved figures are for{" "}
            {handover.taxYear}; check HMRC’s instructions and deadlines for that
            year before entering its figures. Do not use these screenshots to
            select a different tax year.
          </p>
          <h4 className="text-lg font-semibold">
            Your saved {handover.taxYear} figures
          </h4>
          <StepFigures
            handover={handover}
            boxes={handover.figures.map((row) => row.box)}
            sourceLabels
          />
        </div>
      ) : (
        <>
          <p className="text-sm leading-relaxed">
            The standard online deadline for 2025/26 is{" "}
            {SA_ONLINE_FILING_DEADLINE} at 11:59pm. Check any different deadline
            HMRC has given you.
          </p>
          <div className="rounded-xl bg-muted/50 p-4 text-sm leading-relaxed text-muted-foreground">
            Most screenshots are HMRC training examples for 2025/26, published
            in July 2026. The single-total expenses screen was captured on the
            live HMRC website on 21 October 2026 with demonstration details. Use
            your own details and the amounts shown in this guide. Your screens
            may differ with your answers.
          </div>
          <div className="rounded-xl border border-border p-4 text-sm leading-relaxed">
            <h4 className="font-semibold">Optional HMRC video help</h4>
            <p className="mt-1 text-muted-foreground">
              Watch HMRC’s 2025/26 examples if you want to see the full filing
              process. Enter the figures shown in this guide, not the example
              amounts shown in the videos.
            </p>
            <ul className="mt-3 space-y-2">
              <li>
                <a
                  className="underline underline-offset-4"
                  href="https://www.youtube.com/watch?v=x_-KhA14U2U"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Watch HMRC’s self-employment video
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
              <li>
                <a
                  className="underline underline-offset-4"
                  href="https://www.youtube.com/watch?v=N4b0ZENXY18"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Watch HMRC’s starting video
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
              <li>
                <a
                  className="underline underline-offset-4"
                  href="https://www.youtube.com/watch?v=cRvG3ih4Op8"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Watch HMRC’s finishing video
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
            </ul>
          </div>
          <Accordion multiple defaultValue={["start"]} className="gap-3">
            {ONLINE_FILING_STEPS.map((step, index) => (
              <AccordionItem
                key={step.id}
                value={step.id}
                className="rounded-xl border border-border px-4"
              >
                <AccordionTrigger className="gap-3 py-4 text-left text-base font-semibold hover:no-underline">
                  <span>
                    <span className="mr-2 text-muted-foreground">
                      {index + 1}.
                    </span>
                    {step.title}
                  </span>
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pb-5">
                  {step.paragraphs.map((paragraph) => (
                    <p
                      key={
                        typeof paragraph === "string"
                          ? paragraph
                          : paragraph.before
                      }
                      className="text-sm leading-relaxed"
                    >
                      {typeof paragraph === "string" ? (
                        paragraph
                      ) : (
                        <>
                          {paragraph.before}
                          <a
                            className="underline underline-offset-4"
                            href={
                              paragraph.link === "hmrc"
                                ? HMRC_ONLINE_FILING_URL
                                : "#amendment-walkthrough"
                            }
                            {...(paragraph.link === "hmrc"
                              ? {
                                  target: "_blank",
                                  rel: "noopener noreferrer",
                                }
                              : { onClick: () => setShowAmendment(true) })}
                          >
                            {paragraph.label}
                            {paragraph.link === "hmrc" && (
                              <span className="sr-only">
                                {" "}
                                (opens in a new tab)
                              </span>
                            )}
                          </a>
                          {paragraph.after}
                        </>
                      )}
                    </p>
                  ))}
                  {step.id === "expenses" && (
                    <div className="rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm leading-relaxed">
                      <p className="font-semibold">
                        Use the single-total option
                      </p>
                      <p className="mt-1">
                        The detailed breakdown opens different fields. Your
                        Quibo supplies one total, so select “as a single total
                        value” to reveal HMRC’s “Total allowable expenses”
                        field.
                      </p>
                    </div>
                  )}
                  <StepFigures
                    handover={handover}
                    boxes={step.boxes}
                    showOnlineQuestion
                  />
                  {step.images.map((name) => (
                    <HmrcExample key={name} name={name} />
                  ))}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <div id="amendment-walkthrough" className="space-y-4">
            <Button
              variant="outline"
              aria-expanded={showAmendment}
              onClick={() => setShowAmendment((value) => !value)}
            >
              {showAmendment
                ? "Hide amendment walkthrough"
                : "View amendment walkthrough"}
            </Button>
            {showAmendment && (
              <div className="space-y-4">
                <h4 className="text-lg font-semibold">Already filed?</h4>
                <AmendmentGuide handover={handover} />
              </div>
            )}
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Check HMRC’s amendment rules and time limits:{" "}
            <a
              className="underline underline-offset-4"
              href={AMENDMENT_GUIDANCE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Read HMRC’s amendment guidance
            </a>
            . This annual-return guide does not replace any separate Making Tax
            Digital obligations. If HMRC requires software or a route this guide
            does not cover, follow its instructions or contact support.
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Screenshots: © Crown copyright, HM Revenue &amp; Customs. Source
            links beside teaching images open the official HMRC videos. Contains
            public sector information licensed under the{" "}
            <a
              className="underline"
              href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open Government Licence v3.0
            </a>
            . Quibo is independent of HMRC.
          </p>
        </>
      )}
    </section>
  );
}

function HmrcExample({ name }: { name: string }) {
  if (name === "total-expenses")
    return (
      <LiveHmrcExample
        flow="filing_2025_26"
        file="26_single_total_expenses"
        label="single-total expenses"
        year="2025/26"
      />
    );
  const shot = screenshots.find((row) => row.file.endsWith(`/${name}.png`));
  if (!shot) return null;
  const src = `/${shot.file.replace(/^public\//, "")}`;
  const label = name.replaceAll("-", " ");
  return (
    <figure className="space-y-2">
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={`Enlarge HMRC example: ${label}`}
      >
        <Image
          src={src}
          alt={`HMRC example: ${label}, 2025/26 Self Assessment`}
          width={1440}
          height={1080}
          unoptimized
          className="h-auto w-full"
        />
      </a>
      <figcaption className="flex flex-wrap justify-between gap-2 text-xs leading-relaxed text-muted-foreground">
        <span>HMRC example, 2025/26. Select the image to enlarge.</span>
        <a
          href={shot.source}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4"
        >
          Official HMRC source ({Math.floor(shot.timestampSeconds / 60)}:
          {String(shot.timestampSeconds % 60).padStart(2, "0")})
        </a>
      </figcaption>
    </figure>
  );
}

function AmendmentGuide({ handover }: { handover: OnlineHandover }) {
  return (
    <>
      <div className="rounded-xl bg-muted/50 p-4 text-sm leading-relaxed text-muted-foreground">
        These are 2024/25 amendment example screens captured on HMRC’s website
        on 21 October 2026, with personal details replaced. Your saved figures
        are for {handover.taxYear}; select that year in your own account. HMRC
        screens and available options may differ for another year or filing
        method. The example amounts are hidden; use the revised figures here and
        records.
      </div>
      <Accordion multiple defaultValue={["find-return"]} className="gap-3">
        {ONLINE_AMENDMENT_STEPS.map((step, index) => (
          <AccordionItem
            key={step.id}
            value={step.id}
            className="rounded-xl border border-border px-4"
          >
            <AccordionTrigger className="gap-3 py-4 text-left text-base font-semibold hover:no-underline">
              <span>
                <span className="mr-2 text-muted-foreground">{index + 1}.</span>
                {step.title}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-4 pb-5">
              {step.paragraphs.map((paragraph) => (
                <p key={paragraph} className="text-sm leading-relaxed">
                  {paragraph}
                </p>
              ))}
              <StepFigures handover={handover} boxes={step.boxes} />
              {step.images.map((shot) => (
                <LiveHmrcExample
                  key={shot.file}
                  flow="amendments_2024_25"
                  file={shot.file}
                  label={shot.label}
                  year="2024/25"
                />
              ))}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Screenshots: © Crown copyright, HM Revenue &amp; Customs. Contains
        public sector information licensed under the{" "}
        <a
          className="underline"
          href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Open Government Licence v3.0
        </a>
        . Quibo is independent of HMRC.
      </p>
    </>
  );
}

function StepFigures({
  handover,
  boxes,
  showOnlineQuestion = false,
  sourceLabels = false,
}: {
  handover: OnlineHandover;
  boxes: readonly string[];
  showOnlineQuestion?: boolean;
  sourceLabels?: boolean;
}) {
  return boxes.map((box) => {
    const row = handover.figures.find((value) => value.box === box);
    if (!row) return null;
    const field = ONLINE_FILING_FIELDS[box];
    const label = sourceLabels ? row.label : (field?.label ?? row.label);
    return (
      <div
        key={box}
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
      >
        <div>
          <p className="text-sm font-semibold">Your {label}</p>
          {showOnlineQuestion && field?.onlineQuestion && (
            <p className="mt-1 max-w-prose text-sm leading-relaxed">
              <span className="font-medium">
                {field.comparison
                  ? "Compare with HMRC’s result: "
                  : "On HMRC, look for: "}
              </span>
              {field.onlineQuestion}
            </p>
          )}
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {row.action.kind === "copy"
              ? row.action.display
              : "No amount supplied"}
          </p>
        </div>
        {row.action.kind === "copy" && !field?.comparison && (
          <CopyFigureButton
            value={row.action.copyValue}
            label={`${label} for this step`}
          />
        )}
        {field?.comparison && !showOnlineQuestion && (
          <span className="text-xs text-muted-foreground">
            Compare with HMRC’s result
          </span>
        )}
      </div>
    );
  });
}

function LiveHmrcExample({
  flow,
  file,
  label,
  year,
}: {
  flow: "filing_2025_26" | "amendments_2024_25";
  file: string;
  label: string;
  year: string;
}) {
  const base = `/hmrc/online-filing/live-captures/${flow}`;
  const desktop = `${base}/desktop_views/${file}.png`;
  const mobile = `${base}/mobile_views/${file}.png`;
  const highlights = HMRC_LIVE_HIGHLIGHTS[file];
  return (
    <figure className="space-y-2">
      <a
        href={desktop}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={`Open original HMRC ${label} example`}
      >
        <span className="relative block">
          <picture>
            <source media="(max-width: 639px)" srcSet={mobile} />
            <Image
              src={desktop}
              alt={`HMRC ${flow === "filing_2025_26" ? "live" : "amendment"} example: ${label}, ${year} Self Assessment`}
              width={1440}
              height={highlights?.desktop.height ?? 1080}
              unoptimized
              className="block h-auto w-full"
            />
          </picture>
          {highlights && (
            <>
              <HighlightOverlay view="desktop" image={highlights.desktop} />
              <HighlightOverlay view="mobile" image={highlights.mobile} />
            </>
          )}
        </span>
      </a>
      <figcaption className="text-xs leading-relaxed text-muted-foreground">
        HMRC example, {year}, captured 21 October 2026. Use the amounts in your
        guide, not the example.{" "}
        {highlights && <>Highlighted: {highlights.target}. </>}
        Open the full-size unmarked original{" "}
        <a
          href={desktop}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          desktop screenshot
        </a>{" "}
        or{" "}
        <a
          href={mobile}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          mobile screenshot
        </a>
        .
      </figcaption>
    </figure>
  );
}

function HighlightOverlay({
  view,
  image,
}: {
  view: "desktop" | "mobile";
  image: {
    width: number;
    height: number;
    areas: readonly (readonly number[])[];
  };
}) {
  return (
    <svg
      aria-hidden="true"
      data-view={view}
      className={`pointer-events-none absolute inset-0 size-full ${view === "desktop" ? "hidden sm:block" : "block sm:hidden"}`}
      viewBox={`0 0 ${image.width} ${image.height}`}
      preserveAspectRatio="none"
    >
      {image.areas.map(([x, y, width, height]) => (
        <g key={`${x}-${y}-${width}-${height}`}>
          <rect
            x={x}
            y={y}
            width={width}
            height={height}
            rx="4"
            fill="none"
            stroke="var(--ring)"
            strokeWidth="8"
            vectorEffect="non-scaling-stroke"
          />
          <rect
            x={x}
            y={y}
            width={width}
            height={height}
            rx="4"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="4"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}
    </svg>
  );
}
