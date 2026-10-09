"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  RevisionFields,
  useRevisionFetch,
} from "@/components/return-revisions/RevisionContext";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import { describeAnswer } from "@/lib/live-questions/describe-answer";
import type { EditableAnswer } from "@/lib/live-questions/editable-answers";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { PreviousAnswer, SingleQuestion } from "./QuestionRunner";

/**
 * "Change something you told us", on the screen where the figure is authorised.
 *
 * THE HALF ITEM 16 LEFT OPEN. Its Back button covers the flow while questions
 * remain; it does nothing for the moment the complaint was about — "It is
 * frustrating for users to reach the final screen and be unable to edit earlier
 * answers." The last answer empties the outstanding set, the page swaps the runner
 * for the authorisation summary, and the runner unmounts along with the Back path it
 * held in component state.
 *
 * So the list here is DERIVED SERVER-SIDE rather than remembered
 * (`lib/live-questions/editable-answers.ts`), which is what makes it survive a
 * reload, a different device, and coming back a week later — none of which the
 * in-flow Back does, and all of which describe how a subbie actually uses this.
 *
 * A LIST, NOT A SECOND WIZARD. In the flow, "back" is a direction. Here every
 * question is already answered, so there is no ordering left to respect and no
 * reason to make someone walk backwards through nine screens to reach the first
 * one. They pick the thing they got wrong.
 *
 * ONE OPEN AT A TIME, and the question renders in place of the list rather than
 * beside it: these are the same question components the flow uses, several of which
 * are a full card with their own submit button, and two of them side by side would
 * read as two questions being asked at once.
 *
 * `router.refresh()` after a save, never local state — the same rule as the flow's
 * own runner. The answer changes what `recompute` produces, so the figure above this
 * panel has to be re-derived by the server; patching anything locally would leave a
 * customer looking at a figure that no longer follows from their answers.
 */
function ChangeAnswerPanelBody({
  ownership,
  editable,
}: {
  /**
   * How this caller proves it may write to the case — a signed-in session
   * carrying its claimed lead, or the case's upload token.
   *
   * ⚠️ THIS COMPONENT'S OWN CLAIM, exactly like the request body it becomes.
   * The route re-derives and checks ownership before writing anything; this
   * component is display only, and passing the wrong value here can only ever
   * produce a 404, never a write to someone else's case.
   */
  ownership: AnswerOwnership;
  /**
   * What may still be changed, in the order it should be offered.
   *
   * Built by `editableAnswers`, which probes the real question deriver rather than
   * rebuilding question shapes — see its doc. An empty list renders nothing at all,
   * which is the honest state for a case whose only answers are the two that HMRC
   * and the vehicle table fix in place.
   */
  editable: readonly EditableAnswer[];
}) {
  const revisionFetch = useRevisionFetch();
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (editable.length === 0) return null;

  const open = editable.find((entry) => entry.question.id === openId) ?? null;

  async function save(answer: AnswerDraft) {
    setError(null);
    setSaving(true);
    try {
      const res = await revisionFetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownership, answer }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(messageFor(data?.error));
        return;
      }
      // Close FIRST, then refresh: the refresh re-derives this list, and leaving the
      // question open across it would re-render a question that has just been
      // answered — the state the flow's own runner resets for the same reason.
      setOpenId(null);
      router.refresh();
    } catch {
      setError(
        "We couldn't save that. Check your connection and try again. Nothing you've already answered has been lost.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card data-slot="change-answer-panel">
      <CardHeader>
        <CardTitle>Need to change something?</CardTitle>
        <CardDescription>
          {open
            ? "Answer it again below: your new answer replaces the old one."
            : "These are the answers your figures are built from. Change any of them and we'll work the figure out again."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error ? (
          <p role="alert" className="font-medium text-destructive text-sm">
            {error}
          </p>
        ) : null}

        {open ? (
          <>
            <PreviousAnswer answer={open.answer} count={1} />
            <SingleQuestion
              question={open.question}
              onAnswer={(answer) => {
                void save(answer);
              }}
            />
            <div>
              <Button
                type="button"
                variant="subtle-link"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setError(null);
                  setOpenId(null);
                }}
              >
                Leave it as it is
              </Button>
            </div>
          </>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {editable.map((entry) => (
              <li
                key={entry.question.id}
                data-slot="change-answer-row"
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-sm">{labelFor(entry)}</p>
                  {/* What they said, from the same formatter the flow's own Back
                      panel uses — so the two surfaces can never describe one
                      answer differently. */}
                  <p className="break-words text-muted-foreground text-sm">
                    {describeAnswer(entry.answer)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setError(null);
                    setOpenId(entry.question.id);
                  }}
                  // Names the answer, because a column of identical "Change"
                  // buttons is unusable to a screen-reader user listing them.
                  aria-label={`Change: ${labelFor(entry)}`}
                >
                  <Pencil className="size-4" aria-hidden />
                  Change
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * What to call an answer in the list.
 *
 * Deliberately NOT the question's own heading: those are written as questions
 * ("What were you paid, and how much tax was taken?") and a column of them reads as
 * an interrogation rather than a list of things you told us. Per-merchant and
 * per-vehicle rows name the merchant or the vehicle, because "Confirm this merchant"
 * repeated six times identifies nothing.
 */
function labelFor({ question }: EditableAnswer): string {
  switch (question.kind) {
    case "turnover_declared":
      return "What you were paid, and CIS deducted";
    case "cis_materials_declared":
      return "Materials on your CIS statements";
    case "confirm_batch":
    case "confirm_group":
    case "personal_spend":
    case "place_unknown":
    case "cash_withdrawal":
    case "apportionment":
    // `vehicle_attribution` belongs HERE and not with the vehicle rows below: it
    // carries the merchant `group` plus the vehicles to choose between, because the
    // question is "which vehicle was this spend for?" — the subject is the spend.
    case "vehicle_attribution":
      return question.group.exampleDescription;
    case "vehicle_private_use":
    case "missing_vehicle_costs":
    case "vehicle_acquisition":
    case "vehicle_co2":
    case "vehicle_new_and_unused":
    case "vehicle_finance_type":
    case "vehicle_finance_owner_option":
      return question.vehicle.label;
    default:
      // `motor_method` and `vehicle_roster` are filtered out upstream by
      // `replaceability`, so they cannot reach this list. Named rather than
      // thrown: a label is not worth a crash on a screen holding a figure.
      return "An answer you gave";
  }
}

/**
 * Route outcome → copy.
 *
 * `method_locked` cannot arrive here — `replaceability` keeps `motor_method` out of
 * the list entirely — but it is handled anyway, because the wording that matters is
 * "this cannot change", and telling someone to retry something that is fixed by
 * HMRC's rules is the one message that can never come true.
 */
function messageFor(code: string | undefined): string {
  if (code === "method_locked") {
    return "HMRC fixes how a vehicle's costs are worked out the first time you claim for it, so that choice can't be changed here. Get in touch and we'll sort it.";
  }
  return "We couldn't save that just now. Please try again. Nothing you've already answered has been lost.";
}

export function ChangeAnswerPanel(
  props: Parameters<typeof ChangeAnswerPanelBody>[0],
) {
  return (
    <RevisionFields>
      <ChangeAnswerPanelBody {...props} />
    </RevisionFields>
  );
}
