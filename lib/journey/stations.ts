/**
 * Where a subbie stands in the journey, for the subbie: PURE, and derived from
 * ARTEFACTS rather than from the page they happen to be on.
 *
 * That choice is the whole design, and it is the same one `caseStageFrom` made
 * before this superseded it. A rail driven by the current URL would tell someone
 * returning on their upload link that they were back at the estimate, when they
 * had already sent twelve statements.
 *
 * NO FIGURES HERE, EVER. This feeds surfaces reachable from a link with no
 * account behind it. It says where the case is, never what it is worth.
 */
import type { Step } from "@/lib/calculator/steps";

/** The stations, in order. */
export type JourneyStation =
  | "estimate"
  | "cis_documents"
  | "bank_documents"
  | "ai_review"
  | "questions"
  | "form";

export const JOURNEY_STATIONS: readonly JourneyStation[] = [
  "estimate",
  "cis_documents",
  "bank_documents",
  "ai_review",
  "questions",
  "form",
];

/**
 * FOUR states, not three.
 *
 * `passed_without_sending` exists because both document steps are skippable.
 * Marking everything behind the current position "done" would claim a subbie
 * sent CIS statements they skipped, and it is also what makes a skipped step
 * visibly recoverable rather than a dead end.
 */
export type JourneyStationState =
  | "done"
  | "current"
  | "upcoming"
  | "passed_without_sending";

/** What we actually hold for this lead. Counts, never contents. */
export interface JourneyArtifacts {
  /** Either arrival marker: `submitted_at` or `statements_received_at`. */
  cisDocumentsReceived: boolean;
  statementBatchCount: number;
  parsedStatementCount: number;
  answerCount: number;
  declarationCount: number;
}

/**
 * THE THREE-WAY DISTINCTION THE RAIL DEPENDS ON, as a type rather than a
 * convention.
 *
 * `no_lead` and `unreadable` both mean "we hold no counts", and collapsing them
 * is the bug this union prevents: pre-capture there is genuinely nothing to
 * know and the rail should draw, while a failed read means the counts exist and
 * we could not see them, so the rail must not draw at all. Rendering zeros in
 * the second case tells someone who uploaded last week that we are still
 * waiting.
 */
export type JourneyKnowledge =
  | { kind: "no_lead" }
  | { kind: "unreadable" }
  | { kind: "known"; artifacts: JourneyArtifacts };

/** One station, resolved for rendering. */
export interface JourneyRailModel {
  station: JourneyStation;
  label: string;
  state: JourneyStationState;
}

export interface JourneyStationCopy {
  /** The circle's label. Always rendered. */
  label: string;
  /** What is true while this station is the current one. */
  caption: string;
  /**
   * Whether the subbie is waiting on US at this station. Only these get the
   * turnaround appended, because "we usually come back to you in a few working
   * days" is nonsense under a station that is waiting on them.
   */
  awaitsUs: boolean;
}

/**
 * The wording, one entry per station.
 *
 * A Record keyed on the union, so adding a station without writing its copy is a
 * compile error rather than a blank circle on a customer's screen.
 *
 * `ai_review` carries the wording the retired `CaseProgress` panel showed, so
 * the reassurance Aaron asked for on 3 July 2026 survives the panel's removal.
 */
export const JOURNEY_STATION_COPY: Record<JourneyStation, JourneyStationCopy> =
  {
    estimate: {
      label: "Estimate",
      caption:
        "Answer one question and we'll show you what your refund could be worth.",
      awaitsUs: false,
    },
    cis_documents: {
      label: "CIS documents",
      caption:
        "Send us your CIS statements for the tax year. You can come back to this link at any time: nothing is lost if you stop halfway.",
      awaitsUs: false,
    },
    bank_documents: {
      label: "Bank documents",
      caption:
        "Send us your bank statements. You can come back to this link at any time: nothing is lost if you stop halfway.",
      awaitsUs: false,
    },
    ai_review: {
      label: "AI review",
      caption:
        "They're safe with us and in the queue to be checked. You don't need to do anything else for now. We'll be in touch.",
      awaitsUs: true,
    },
    questions: {
      label: "Questions",
      caption:
        "There are a few things only you can tell us. Answer them and we'll finish working out your figure.",
      awaitsUs: false,
    },
    form: {
      label: "Form",
      caption: "Your return is ready to check, print, sign and post.",
      awaitsUs: false,
    },
  };

/** Whether this station's own artefact is present. */
function artifactPresent(
  station: JourneyStation,
  knowledge: JourneyKnowledge,
): boolean {
  // The estimate's artefact IS the lead row, so it is present exactly when we
  // hold counts at all.
  if (knowledge.kind !== "known") return false;
  const a = knowledge.artifacts;
  switch (station) {
    case "estimate":
      return true;
    case "cis_documents":
      return a.cisDocumentsReceived;
    case "bank_documents":
      return a.statementBatchCount > 0;
    case "ai_review":
      return a.parsedStatementCount > 0;
    case "questions":
      return a.answerCount > 0;
    case "form":
      return a.declarationCount > 0;
  }
}

/**
 * The stations a rail should draw, or null when it must not draw at all.
 *
 * MONOTONE BY CONSTRUCTION: every artefact only ever accumulates, so a subbie
 * who refreshes can never watch their rail run backwards.
 */
export function journeyStationsFrom(
  knowledge: JourneyKnowledge,
  position: JourneyStation | null,
  options: { formReachable: boolean },
): JourneyRailModel[] | null {
  if (knowledge.kind === "unreadable") return null;
  if (!position) return null;

  const stations = JOURNEY_STATIONS.filter(
    (s) => s !== "form" || options.formReachable,
  );

  // A `form` position with the form closed would index to -1 and mark every
  // station upcoming. Clamp to the last station we are actually drawing.
  const raw = stations.indexOf(position);
  const current = raw === -1 ? stations.length - 1 : raw;

  return stations.map((station, i) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    state:
      i === current
        ? "current"
        : i < current
          ? artifactPresent(station, knowledge)
            ? "done"
            : "passed_without_sending"
          : "upcoming",
  }));
}

/**
 * Where the artefacts say they are: the station AFTER the furthest one with an
 * artefact, clamped to the last. This is the direct generalisation of
 * `caseStageFrom`.
 */
export function positionFromArtifacts(
  artifacts: JourneyArtifacts,
): JourneyStation {
  const knowledge: JourneyKnowledge = { kind: "known", artifacts };
  // `estimate` counts here. Its artefact is the lead row, which exists whenever
  // we hold artefacts at all, so an empty set still puts the position at
  // `cis_documents` rather than back on the estimate.
  let furthest = -1;
  JOURNEY_STATIONS.forEach((station, i) => {
    if (artifactPresent(station, knowledge)) {
      furthest = i;
    }
  });
  const next = furthest + 1;
  return JOURNEY_STATIONS[Math.min(next, JOURNEY_STATIONS.length - 1)];
}

/**
 * Where the calculator's own step says they are.
 *
 * `vat` and `region` return null: they are out-of-scope gates, dead ends rather
 * than stops on the line, and a rail suggesting there is more to come is the
 * opposite of what those two screens say.
 */
export function positionFromStep(step: Step): JourneyStation | null {
  switch (step) {
    case "input":
    case "result":
    // Capture is the end of the estimate rather than a station of its own.
    case "capture":
      return "estimate";
    case "cis":
      return "cis_documents";
    case "upload":
      return "bank_documents";
    case "done":
      return "ai_review";
    case "file_help":
    case "box_guide":
    case "declaration":
    case "prepare_return":
      return "form";
    case "vat":
    case "region":
      return null;
  }
}

/** The later of two positions. Artefacts win, so the rail never goes backwards. */
export function furthestPosition(
  a: JourneyStation | null,
  b: JourneyStation | null,
): JourneyStation | null {
  if (!a) return b;
  if (!b) return a;
  return JOURNEY_STATIONS.indexOf(a) >= JOURNEY_STATIONS.indexOf(b) ? a : b;
}

/**
 * The caption, with the turnaround appended only where one has been agreed AND
 * the station is one we are working on.
 *
 * Two separate sentences rather than an interpolated one: a null timeframe must
 * leave grammatical copy behind, not a dangling "we'll be back to you in .".
 * `CASE_RESPONSE_TIME` is null until Aaron sets it, and the UI renders his
 * phrase verbatim.
 */
export function journeyCaption(
  station: JourneyStation,
  responseTime: string | null,
): string {
  const { caption, awaitsUs } = JOURNEY_STATION_COPY[station];
  if (!responseTime || !awaitsUs) return caption;
  return `${caption} We usually come back to you ${responseTime}.`;
}
