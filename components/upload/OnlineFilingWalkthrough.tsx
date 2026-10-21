"use client";

import Image from "next/image";
import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { SA_ONLINE_FILING_DEADLINE } from "@/config/hmrc-boxes";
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
  const supportedYear = handover.taxYear.replace("-", "/") === "2025/26";
  return (
    <section
      className="space-y-5 border-t border-border pt-6"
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
          ? "You have already filed this return. Use your revised table to correct the existing return through HMRC’s amendment process. Updating Quibo does not amend your return with HMRC."
          : "Quibo does not submit your return. Use your filing table to complete the self-employment section, then check and submit the whole return yourself on HMRC’s website."}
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
        <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed">
          <li>
            Check HMRC’s amendment time limits and follow the method for how you
            originally filed: online, on paper or through software.
          </li>
          <li>
            Open the existing return and compare the corrected entries with your
            revised filing table. Do not submit a second original return.
          </li>
          <li>
            Check the recalculated tax and complete HMRC’s amendment submission.
            Keep the confirmation or proof of posting required by that method.
          </li>
        </ol>
      ) : !supportedYear ? (
        <p className="text-sm leading-relaxed">
          These screenshots cover 2025/26. Your saved table is for{" "}
          {handover.taxYear}; check HMRC’s instructions and deadlines for that
          year before entering its figures. Do not use these screenshots to
          select a different tax year.
        </p>
      ) : (
        <>
          <p className="text-sm leading-relaxed">
            The standard online deadline for 2025/26 is{" "}
            {SA_ONLINE_FILING_DEADLINE} at 11:59pm. Check any different deadline
            HMRC has given you.
          </p>
          <div className="rounded-xl bg-muted/50 p-4 text-sm leading-relaxed text-muted-foreground">
            Screenshots are genuine HMRC training examples for 2025/26,
            published in July 2026 and reviewed on 20 October 2026. Alex Smith
            and any example amounts belong to HMRC’s demonstration. Use your own
            details and the amounts in your filing table. Your screens may
            differ with your answers.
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
                    <p key={paragraph} className="text-sm leading-relaxed">
                      {paragraph}
                    </p>
                  ))}
                  {step.id === "expenses" && (
                    <div className="rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm leading-relaxed">
                      <p className="font-semibold">
                        Use the single-total option
                      </p>
                      <p className="mt-1">
                        The detailed breakdown opens different fields. Your
                        Quibo table supplies one total, so select “as a single
                        total value” to reveal HMRC’s “Total allowable expenses”
                        field.
                      </p>
                    </div>
                  )}
                  {step.boxes.map((box) => {
                    const row = handover.figures.find(
                      (value) => value.box === box,
                    );
                    if (!row) return null;
                    const field = ONLINE_FILING_FIELDS[box];
                    return (
                      <div
                        key={box}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
                      >
                        <div>
                          <p className="text-sm font-semibold">
                            Your {field?.label ?? row.label}
                          </p>
                          {field?.onlineQuestion && (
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
                            label={`${field?.label ?? row.label} for this step`}
                          />
                        )}
                      </div>
                    );
                  })}
                  {step.images.map((name) => (
                    <HmrcExample key={name} name={name} />
                  ))}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Already filed?{" "}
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
            links beside each image open the official teaching video. Contains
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
