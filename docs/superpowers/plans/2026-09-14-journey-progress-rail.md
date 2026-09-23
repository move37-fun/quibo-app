# Journey Progress Rail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a six-station progress rail across the whole customer journey, replacing the three-stage `CaseProgress` panel, so a subbie can always see where they are and how much is left.

**Architecture:** One pure module (`lib/journey/stations.ts`) derives station states from artifacts we actually hold, never from the current URL. One presentational component (`JourneyRail`) renders them and is safe in both Server and Client Components. Two feeders supply it: server pages read artifacts directly, the calculator runs on step position alone until a `leadId` exists and then fetches. `CaseProgress` and `DoneCaseProgress` are deleted.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind v4 (CSS-first, no config file), shadcn/ui `base-nova` on Base UI, Vitest, Supabase (service-role reads only).

**Spec:** `docs/superpowers/specs/2026-09-11-journey-progress-rail-design.md`

## Global Constraints

Every task's requirements implicitly include this section.

- **Spelling is split between prose and code. Get this right, it is not a preference.**
  - **Prose is British English**, per this repo's `CLAUDE.md`: UI copy, docs, comments, commit messages, PR bodies. `organise`, `categorise`, `behaviour`, `colour`, `analyse`, `cancelled`.
  - ⛔ **Code is American English, unconditionally.** Type, function, variable and component names, filenames, route paths, config keys, env vars, database tables and columns, JSON keys, CSS. A repo whose prose is British still writes `normalizeAmount`. So: `JourneyArtifacts`, `positionFromArtifacts`, `artifactPresent`, and a local variable is `artifacts`, never `artefacts`.
  - **Never respell a name we do not own**, in either direction.
  - ⛔ **Never respell EXISTING code in this PR.** A dialect correction to existing code is one scheduled pass over the whole repo, never piecemeal and never folded into a feature PR. `loadCaseArtefacts` and `CaseArtefacts` keep their current spelling here even though they sit beside the new American names. That inconsistency is deliberate and is logged for the scheduled pass.
- **No em dashes in copy.** `npm run check:no-em-dash` fails the build and is its own CI step. Scope: strings and JSX prose under `app/ components/ config/ emails/ lib/`, outside comments, excluding test files. Replace with a colon, comma, semicolon, parentheses or full stop. Never blanket-swap for a hyphen.
- **No figures on any token-reachable surface.** The rail says where the case is, never what it is worth. No counts cross the wire from `/api/case/progress`.
- **Never derive a station from `leads.status`.** Artefact counts only.
- **Accessibility:** `aria-current="step"` carries position, never colour alone. Labels always rendered. Ordered list. The four states must be distinguishable without colour.
- **Components** PascalCase, **lib/config modules** kebab-case.
- **Style with semantic tokens and `cn()`**, never raw hex.
- Work in the existing worktree at `.claude/worktrees/journey-progress-rail` on branch `feature/journey-progress-rail`. Run `npm ci` there before the first build.
- Use `/usr/bin/git` (the RTK hook rewrites bare `git` and the worktree guard refuses it). No `&&` chains or heredocs in this worktree: the guard rejects them.
- Test commands: `npm test` (all), `npx vitest run <path>` (one file), `npm run typecheck`, `npm run build`, `npm run check:no-em-dash`.

---

## File Structure

**Create**

| File | Responsibility |
| --- | --- |
| `lib/journey/stations.ts` | The pure station model: union, states, copy, derivation, position helpers |
| `lib/journey/stations.test.ts` | Its unit tests |
| `components/journey/JourneyRail.tsx` | Presentational rail, no hooks, no data access |
| `components/journey/JourneyRail.test.tsx` | Render and accessibility tests |
| `components/journey/JourneyRailClient.tsx` | The calculator's feeder, fetches once on mount |
| `components/journey/JourneyRailClient.test.tsx` | Its tests |

**Modify**

| File | Change |
| --- | --- |
| `lib/case-status/progress.ts` | Delete the stage model, keep nothing but what still has callers |
| `lib/case-status/store.ts` | Two further counted queries |
| `app/api/case/progress/route.ts` | Return station states instead of a stage |
| `app/upload/[token]/page.tsx` | `CaseProgress` becomes `JourneyRail` |
| `app/upload/[token]/questions/page.tsx` | Mount the rail |
| `app/dashboard/questions/page.tsx` | Mount the rail, repoint `CheckingNotice` |
| `app/estimate/[token]/page.tsx` | Mount the rail |
| `components/Calculator.tsx` | Mount `JourneyRailClient` at the top of the Card |

**Delete**

| File | Note |
| --- | --- |
| `components/calculator/DoneCaseProgress.tsx` | Task 5. Superseded by `JourneyRailClient` |
| `components/calculator/DoneCaseProgress.test.tsx` | Task 5, with it |
| `components/upload/CaseProgress.tsx` | Task 6. Superseded by `JourneyRail` |
| `lib/case-status/progress.ts` | Task 6, once nothing imports the stage model |
| `lib/case-status/progress.test.ts` | Task 6, with it |

---

## Run order

Execute by task NUMBER, not by position in this document: **1, 2, 3, 4, 5, 6, 7**. Tasks 5 and 6 were swapped after the pre-flight scan and Task 6 is printed above Task 5. The reason is in each task's note, and the dependency is real: deleting `CaseProgress` and the stage model (Task 6) is only safe once `DoneCaseProgress` is gone (Task 5).

---

### Task 1: The pure station model

**Files:**
- Create: `lib/journey/stations.ts`
- Test: `lib/journey/stations.test.ts`

**Interfaces:**
- Consumes: nothing. This task is dependency-free by design.
- Produces: `JourneyStation`, `JOURNEY_STATIONS`, `JourneyStationState`, `JourneyKnowledge`, `JourneyArtifacts`, `JourneyRailModel`, `JOURNEY_STATION_COPY`, `journeyStationsFrom(knowledge, position, options)`, `positionFromArtifacts(artifacts)`, `positionFromStep(step)`, `furthestPosition(a, b)`, `journeyCaption(station, responseTime)`.

- [ ] **Step 1: Write the failing test**

Create `lib/journey/stations.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  JOURNEY_STATION_COPY,
  JOURNEY_STATIONS,
  type JourneyArtifacts,
  type JourneyKnowledge,
  journeyCaption,
  journeyStationsFrom,
  furthestPosition,
  positionFromArtifacts,
  positionFromStep,
} from "./stations";

function artifacts(over: Partial<JourneyArtifacts> = {}): JourneyArtifacts {
  return {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    answerCount: 0,
    declarationCount: 0,
    ...over,
  };
}

const known = (over: Partial<JourneyArtifacts> = {}): JourneyKnowledge => ({
  kind: "known",
  artifacts: artifacts(over),
});

const OPEN = { formReachable: true };

function stateOf(
  rail: ReturnType<typeof journeyStationsFrom>,
  station: string,
) {
  return rail?.find((s) => s.station === station)?.state;
}

describe("journeyStationsFrom", () => {
  it("renders nothing when the counts could not be read", () => {
    expect(journeyStationsFrom({ kind: "unreadable" }, "estimate", OPEN)).toBe(
      null,
    );
  });

  it("renders nothing when there is no position to show", () => {
    expect(journeyStationsFrom(known(), null, OPEN)).toBe(null);
  });

  // Pre-capture there is genuinely nothing to know, which is NOT the same as a
  // failed read. The rail must still draw, honestly, from position alone.
  it("draws from position alone before a lead exists", () => {
    const rail = journeyStationsFrom({ kind: "no_lead" }, "estimate", OPEN);
    expect(stateOf(rail, "estimate")).toBe("current");
    expect(stateOf(rail, "cis_documents")).toBe("upcoming");
  });

  it("marks the estimate done once a lead exists", () => {
    const rail = journeyStationsFrom(known(), "cis_documents", OPEN);
    expect(stateOf(rail, "estimate")).toBe("done");
  });

  // THE FAILURE THIS EXISTS TO PREVENT. Both document steps are skippable, and
  // marking everything left of the position "done" would tell a subbie who
  // skipped CIS that they had sent CIS statements.
  it("marks a skipped station passed_without_sending, never done", () => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1 }),
      "ai_review",
      OPEN,
    );
    expect(stateOf(rail, "cis_documents")).toBe("passed_without_sending");
    expect(stateOf(rail, "bank_documents")).toBe("done");
  });

  it("omits the form station entirely when it cannot be reached", () => {
    const rail = journeyStationsFrom(known(), "questions", {
      formReachable: false,
    });
    expect(rail?.some((s) => s.station === "form")).toBe(false);
  });

  it("clamps a form position to the last station when the form is closed", () => {
    const rail = journeyStationsFrom(known(), "form", { formReachable: false });
    expect(stateOf(rail, "questions")).toBe("current");
  });

  it("gives every station a label", () => {
    const rail = journeyStationsFrom(known(), "estimate", OPEN);
    for (const entry of rail ?? []) {
      expect(entry.label.length).toBeGreaterThan(0);
    }
  });
});

describe("positionFromArtifacts", () => {
  it("starts at the estimate when nothing has arrived", () => {
    expect(positionFromArtifacts(artifacts())).toBe("cis_documents");
  });

  it("advances past the documents once both have arrived", () => {
    expect(
      positionFromArtifacts(
        artifacts({ cisDocumentsReceived: true, statementBatchCount: 1 }),
      ),
    ).toBe("ai_review");
  });

  it("reaches the form once a declaration is recorded", () => {
    expect(
      positionFromArtifacts(
        artifacts({
          cisDocumentsReceived: true,
          statementBatchCount: 1,
          parsedStatementCount: 2,
          answerCount: 3,
          declarationCount: 1,
        }),
      ),
    ).toBe("form");
  });
});

describe("positionFromStep", () => {
  it("maps the estimate steps onto the estimate station", () => {
    expect(positionFromStep("input")).toBe("estimate");
    expect(positionFromStep("result")).toBe("estimate");
    expect(positionFromStep("capture")).toBe("estimate");
  });

  it("maps the two upload steps onto their own stations", () => {
    expect(positionFromStep("cis")).toBe("cis_documents");
    expect(positionFromStep("upload")).toBe("bank_documents");
  });

  it("maps the filing steps onto the form", () => {
    expect(positionFromStep("declaration")).toBe("form");
    expect(positionFromStep("prepare_return")).toBe("form");
  });

  // The two out-of-scope gates are dead ends, not stops on the line. A rail
  // implying more is coming is the opposite of what those screens say.
  it("returns null for the out of scope gates", () => {
    expect(positionFromStep("vat")).toBe(null);
    expect(positionFromStep("region")).toBe(null);
  });
});

describe("furthestPosition", () => {
  // Artefacts win over the step, or the rail walks backwards on a revisit.
  it("takes the later of the two", () => {
    expect(furthestPosition("ai_review", "estimate")).toBe("ai_review");
    expect(furthestPosition("estimate", "questions")).toBe("questions");
  });

  it("takes whichever one is known", () => {
    expect(furthestPosition(null, "questions")).toBe("questions");
    expect(furthestPosition("cis_documents", null)).toBe("cis_documents");
    expect(furthestPosition(null, null)).toBe(null);
  });
});

describe("journeyCaption", () => {
  it("leaves grammatical copy behind when no turnaround is set", () => {
    const caption = journeyCaption("ai_review", null);
    expect(caption).toBe(JOURNEY_STATION_COPY.ai_review.caption);
    expect(caption.endsWith(".")).toBe(true);
  });

  it("appends the turnaround only where we are the ones working", () => {
    expect(journeyCaption("ai_review", "in a few working days")).toContain(
      "in a few working days",
    );
    expect(journeyCaption("cis_documents", "in a few working days")).toBe(
      JOURNEY_STATION_COPY.cis_documents.caption,
    );
  });
});

describe("JOURNEY_STATIONS", () => {
  it("has copy for every station", () => {
    for (const station of JOURNEY_STATIONS) {
      expect(JOURNEY_STATION_COPY[station].label.length).toBeGreaterThan(0);
      expect(JOURNEY_STATION_COPY[station].caption.length).toBeGreaterThan(0);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/journey/stations.test.ts`
Expected: FAIL, cannot resolve `./stations`.

- [ ] **Step 3: Write the implementation**

Create `lib/journey/stations.ts`:

```ts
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
export const JOURNEY_STATION_COPY: Record<JourneyStation, JourneyStationCopy> = {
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
 * Where the artifacts say they are: the station AFTER the furthest one with an
 * artefact, clamped to the last. This is the direct generalisation of
 * `caseStageFrom`.
 */
export function positionFromArtifacts(
  artifacts: JourneyArtifacts,
): JourneyStation {
  const knowledge: JourneyKnowledge = { kind: "known", artifacts };
  // `estimate` counts here. Its artefact is the lead row, which exists whenever
  // we hold artifacts at all, so an empty set still puts the position at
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/journey/stations.test.ts`
Expected: PASS, all tests green.

- [ ] **Step 5: Check the copy and types**

Run: `npm run check:no-em-dash`
Expected: exit 0.

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add lib/journey/stations.ts lib/journey/stations.test.ts
/usr/bin/git commit -m "feat(journey): derive six journey stations from artifacts"
```

---

### Task 2: Widen the artefact read

**Files:**
- Modify: `lib/case-status/store.ts`
- Test: `lib/case-status/store.test.ts`

**Interfaces:**
- Consumes: `JourneyArtifacts` from Task 1.
- Produces: `loadCaseArtefacts(leadId): Promise<JourneyArtifacts | null>`, now carrying `answerCount` and `declarationCount`.

The existing function returns `CaseArtefacts` with three fields. It gains two, and its return type becomes `JourneyArtifacts` so there is one artefact shape in the codebase rather than two.

- [ ] **Step 1: Read the existing test and implementation**

Run: `cat lib/case-status/store.test.ts`
Run: `cat lib/case-status/store.ts`

⚠️ **The existing mock queues exactly THREE counts.** Its helper carries the comment "Queue the three counts in the order loadCaseArtefacts reads them: cis, batches, parsed", and all four existing tests depend on it. Going from three queries to five breaks every one of them unless the helper is widened first. Widen the helper to queue FIVE, in the read order: **cis, batches, parsed, answers, declarations**. Reuse that mock pattern exactly rather than inventing a second one, and update the helper's comment to say five.

- [ ] **Step 2: Write the failing test**

Widen the mock helper to five counts, then add to `lib/case-status/store.test.ts`, inside the existing `describe`:

```ts
it("counts answers and declarations alongside the documents", async () => {
  queueCounts({ answers: 4, declarations: 1 });

  const artifacts = await loadCaseArtefacts("lead-1");

  expect(artifacts?.answerCount).toBe(4);
  expect(artifacts?.declarationCount).toBe(1);
});

it("returns null when the answers count fails", async () => {
  // NULL RATHER THAN ZEROS on any failure. A zeroed set renders as "we're
  // waiting for your documents" at someone who uploaded last week, and the two
  // new queries must fail the same way the original three do.
  queueCountError("answers");

  expect(await loadCaseArtefacts("lead-1")).toBe(null);
});
```

Adapt `queueCounts` / `queueCountError` to whatever the existing helper is actually called. Keep the names the file already uses rather than introducing new ones.

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run lib/case-status/store.test.ts`
Expected: FAIL, `answerCount` is undefined.

- [ ] **Step 4: Extend the implementation**

In `lib/case-status/store.ts`, change the import and the return type, and add two queries to the `Promise.all`:

```ts
import type { JourneyArtifacts } from "@/lib/journey/stations";

export async function loadCaseArtefacts(
  leadId: string,
): Promise<JourneyArtifacts | null> {
  const client = getServiceSupabase();
  if (!client) return null;

  const counted = (table: string) =>
    client.from(table).select("id", { count: "exact", head: true });

  const [cis, batches, parsed, answers, declarations] = await Promise.all([
    counted("cis_documents")
      .eq("lead_id", leadId)
      .or("submitted_at.not.is.null,statements_received_at.not.is.null"),
    counted("bank_statement_uploads").eq("lead_id", leadId),
    counted("parsed_statements").eq("lead_id", leadId),
    counted("live_question_answers").eq("lead_id", leadId),
    counted("return_declarations").eq("lead_id", leadId),
  ]);

  if (
    cis.error ||
    batches.error ||
    parsed.error ||
    answers.error ||
    declarations.error
  ) {
    // Messages only: never the lead id, and never a row.
    console.error(
      "[case-status] artefact count failed",
      cis.error?.message ??
        batches.error?.message ??
        parsed.error?.message ??
        answers.error?.message ??
        declarations.error?.message,
    );
    return null;
  }

  return {
    cisDocumentsReceived: (cis.count ?? 0) > 0,
    statementBatchCount: batches.count ?? 0,
    parsedStatementCount: parsed.count ?? 0,
    answerCount: answers.count ?? 0,
    declarationCount: declarations.count ?? 0,
  };
}
```

Keep the `head: true` counts-only property. It is what stops a leaked upload link disclosing anything beyond "documents exist".

- [ ] **Step 5: Verify the column names against the live schema**

Run: `rtk proxy grep -rn "live_question_answers" lib/live-questions/store.ts`
Run: `rtk proxy grep -rn "return_declarations" lib/declarations/store.ts`

Confirm both tables carry a `lead_id` column. If `live_question_answers` is keyed differently, use the column those stores use and note it in the commit message. Do not guess.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run lib/case-status/store.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add lib/case-status/store.ts lib/case-status/store.test.ts
/usr/bin/git commit -m "feat(journey): count answers and declarations with the other artifacts"
```

---

### Task 3: The rail component

> ⚠️ **The bar styling in Step 3 below is SUPERSEDED and must not be copied.** As drafted it gave `done` a solid primary bar and `current` the same bar at `bg-primary/60`, so two of the four states differed only by the alpha of one hue, which fails this plan's own "distinguishable without colour" constraint. The parenthetical in the spec ("fill, outline, and a hatched or dashed treatment") named three treatments for four states, and that is the drafting error underneath it. Corrected in commit `e9ab1e2`: `current` keeps a solid fill matching `done` and gains `ring-2 ring-primary/40 ring-offset-2 ring-offset-background` plus a `font-semibold` label, so the two differ by shape and typography. The Step 1 test that asserted only on `data-state` presence was tautological for the same reason and now asserts on rendered class names.

**Files:**
- Create: `components/journey/JourneyRail.tsx`
- Test: `components/journey/JourneyRail.test.tsx`

**Interfaces:**
- Consumes: `JourneyRailModel`, `journeyCaption`, `JourneyStation` from Task 1; `CASE_RESPONSE_TIME` from `config/case-status.ts`; `cn` from `@/lib/utils`.
- Produces: `JourneyRail({ stations }: { stations: JourneyRailModel[] })`.

Props stay serialisable: no callbacks. `test/no-function-props-from-server-components.test.ts` scans `app/` for function props crossing the RSC boundary, and a handler here would trip it from `/upload/[token]`.

- [ ] **Step 1: Write the failing test**

Create `components/journey/JourneyRail.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { JourneyRail } from "./JourneyRail";
import type { JourneyRailModel } from "@/lib/journey/stations";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers: without this the previous render leaks into `screen`.
afterEach(cleanup);

const RAIL: JourneyRailModel[] = [
  { station: "estimate", label: "Estimate", state: "done" },
  { station: "cis_documents", label: "CIS documents", state: "passed_without_sending" },
  { station: "bank_documents", label: "Bank documents", state: "done" },
  { station: "ai_review", label: "AI review", state: "current" },
  { station: "questions", label: "Questions", state: "upcoming" },
  { station: "form", label: "Form", state: "upcoming" },
];

describe("JourneyRail", () => {
  // A progress bar nobody can read the stages of is decoration.
  it("always renders every label", () => {
    render(<JourneyRail stations={RAIL} />);
    for (const entry of RAIL) {
      expect(screen.getByText(entry.label)).toBeTruthy();
    }
  });

  it("carries the position with aria-current, not colour", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current.length).toBe(1);
    expect(current[0]?.textContent).toContain("AI review");
  });

  it("shows the caption for the current station", () => {
    render(<JourneyRail stations={RAIL} />);
    expect(screen.getByText(/in the queue to be checked/i)).toBeTruthy();
  });

  // The four states must be distinguishable without colour, so each carries a
  // data attribute the styles hang off and a test can assert.
  it("marks a skipped station distinctly from a completed one", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const skipped = container.querySelector(
      '[data-state="passed_without_sending"]',
    );
    const done = container.querySelector('[data-state="done"]');
    expect(skipped).toBeTruthy();
    expect(done).toBeTruthy();
  });

  it("renders nothing when there are no stations", () => {
    const { container } = render(<JourneyRail stations={[]} />);
    expect(container.firstChild).toBe(null);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/journey/JourneyRail.test.tsx`
Expected: FAIL, cannot resolve `./JourneyRail`.

- [ ] **Step 3: Write the implementation**

Create `components/journey/JourneyRail.tsx`:

```tsx
import { CASE_RESPONSE_TIME } from "@/config/case-status";
import {
  type JourneyRailModel,
  journeyCaption,
} from "@/lib/journey/stations";
import { cn } from "@/lib/utils";

/**
 * The journey rail: where a subbie is, and how much is left.
 *
 * Replaced the three-stage `CaseProgress` panel on 2026-09-14. That panel
 * reported where OUR work stood; this reports where the SUBBIE is, which is the
 * question James could not answer on the done screen while the panel was on it.
 *
 * NO FIGURES. Reachable from a link with no account behind it, so it says where
 * the case is and never what it is worth.
 *
 * Plain function component: no hooks, no data access, no `server-only` in its
 * graph, so a Server Component page and the client calculator can both render
 * it. Props stay serialisable, which is also why stations are not clickable:
 * a handler would trip `test/no-function-props-from-server-components.test.ts`.
 */
export function JourneyRail({ stations }: { stations: JourneyRailModel[] }) {
  if (stations.length === 0) return null;

  const current = stations.find((s) => s.state === "current");

  return (
    <section
      data-slot="journey-rail"
      aria-label="Your progress"
      className="w-full"
    >
      <ol className="flex items-start gap-1.5">
        {stations.map((entry) => (
          <li
            key={entry.station}
            data-state={entry.state}
            aria-current={entry.state === "current" ? "step" : undefined}
            className="flex flex-1 flex-col gap-1.5"
          >
            {/* The bar is the marker. `data-state` carries the distinction so
                the four states differ by more than colour: solid for done,
                dashed for a station passed without sending anything. */}
            <span
              aria-hidden
              className={cn(
                "h-1.5 rounded-full border border-transparent",
                entry.state === "done" && "bg-primary",
                entry.state === "current" && "bg-primary/60",
                entry.state === "upcoming" && "bg-border",
                entry.state === "passed_without_sending" &&
                  "border-dashed border-primary/50 bg-transparent",
              )}
            />
            <span
              className={cn(
                "text-[11px] font-medium leading-tight sm:text-xs",
                entry.state === "upcoming"
                  ? "text-muted-foreground"
                  : "text-foreground",
              )}
            >
              {entry.label}
            </span>
          </li>
        ))}
      </ol>

      {current && (
        <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
          {journeyCaption(current.station, CASE_RESPONSE_TIME)}
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run components/journey/JourneyRail.test.tsx`
Expected: PASS.

- [ ] **Step 5: Check the copy**

Run: `npm run check:no-em-dash`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add components/journey/JourneyRail.tsx components/journey/JourneyRail.test.tsx
/usr/bin/git commit -m "feat(journey): render the journey rail"
```

---

### Task 4: The route and the client feeder

**Files:**
- Modify: `app/api/case/progress/route.ts`
- Create: `components/journey/JourneyRailClient.tsx`
- Test: `components/journey/JourneyRailClient.test.tsx`

**Interfaces:**
- Consumes: `loadCaseArtefacts` (Task 2), `journeyStationsFrom`, `positionFromArtifacts`, `furthestPosition`, `positionFromStep` (Task 1), `JourneyRail` (Task 3).
- Produces: `POST /api/case/progress` returning `{ ok: true, artifacts: JourneyArtifacts | null }`; `JourneyRailClient({ leadId, step, formReachable })`.

The route returns artifacts rather than resolved stations, because the client also holds a step position the server does not know, and `furthestPosition` has to combine them. Counts are the artefact shape, so this is the one place to be careful: `statementBatchCount` and the rest are counts.

**Decision, and it must not be skipped:** the route returns BOOLEANS, not counts, so no count crosses the wire. The existing route's rule is that the stage alone crosses and the counts stay server-side. Preserve it.

- [ ] **Step 1: Write the failing test**

Create `components/journey/JourneyRailClient.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JourneyRailClient } from "./JourneyRailClient";

afterEach(cleanup);

const LEAD = "11111111-1111-1111-1111-111111111111";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => body } as Response);

const PRESENCE = {
  cisDocumentsReceived: true,
  hasStatementBatch: true,
  hasParsedStatement: true,
  hasAnswer: false,
  hasDeclaration: false,
};

describe("JourneyRailClient", () => {
  // Pre-capture there is no lead and nothing to fetch, but the rail must still
  // draw: this is the calculator's first screen.
  it("draws from the step alone with no lead", () => {
    render(<JourneyRailClient leadId={null} step="input" formReachable />);
    expect(screen.getByText("Estimate")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("draws nothing on an out of scope gate", () => {
    const { container } = render(
      <JourneyRailClient leadId={null} step="vat" formReachable />,
    );
    expect(container.firstChild).toBe(null);
  });

  it("posts the lead id in the body, never in the URL", async () => {
    answer({ ok: true, presence: PRESENCE });

    render(<JourneyRailClient leadId={LEAD} step="done" formReachable />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/case/progress");
    expect(url).not.toContain(LEAD);
    expect(init.method).toBe("POST");
  });

  // A failed read must not draw zeros: that renders as "we're waiting for your
  // documents" at someone who uploaded last week.
  it("draws nothing when the counts cannot be read", async () => {
    answer({ ok: true, presence: null });

    const { container } = render(
      <JourneyRailClient leadId={LEAD} step="done" formReachable />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container.firstChild).toBe(null));
  });

  it("draws nothing when the request rejects", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(
      <JourneyRailClient leadId={LEAD} step="done" formReachable />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBe(null);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/journey/JourneyRailClient.test.tsx`
Expected: FAIL, cannot resolve `./JourneyRailClient`.

- [ ] **Step 3: Change the route**

Replace the body of `app/api/case/progress/route.ts` after the uuid guard:

```ts
import { NextResponse } from "next/server";
import { isUuid } from "@/lib/admin/audit-fields";
import { loadCaseArtefacts } from "@/lib/case-status/store";

// Per-lead live state: must never be cached.
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;

  // A uuid, not merely a non-empty string: this value goes straight into a
  // Supabase `.eq()` filter, and rejecting the shape here keeps a malformed id
  // from becoming a query error that would read as "counts unavailable".
  if (!isUuid(body?.leadId)) {
    return NextResponse.json(
      { ok: false, error: "leadId must be a uuid" },
      { status: 400 },
    );
  }

  const artifacts = await loadCaseArtefacts(body.leadId);

  // PRESENCE, NOT COUNTS. The rail only ever asks "is there one?", and the
  // counts behind it stay server-side: this route answers a surface reachable
  // from a link with no account behind it.
  //
  // NULL IS NOT A DEFAULT. `loadCaseArtefacts` returns null when the counts
  // cannot be read, and that comes back as `presence: null` so the client draws
  // nothing. Collapsing it to false would render "we're waiting for your
  // documents" at someone who uploaded last week.
  return NextResponse.json({
    ok: true,
    presence: artifacts
      ? {
          cisDocumentsReceived: artifacts.cisDocumentsReceived,
          hasStatementBatch: artifacts.statementBatchCount > 0,
          hasParsedStatement: artifacts.parsedStatementCount > 0,
          hasAnswer: artifacts.answerCount > 0,
          hasDeclaration: artifacts.declarationCount > 0,
        }
      : null,
  });
}
```

- [ ] **Step 4: Write the client feeder**

Create `components/journey/JourneyRailClient.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { JourneyRail } from "@/components/journey/JourneyRail";
import type { Step } from "@/lib/calculator/steps";
import {
  type JourneyArtifacts,
  type JourneyKnowledge,
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
  positionFromStep,
} from "@/lib/journey/stations";

/** What the route sends: presence, never counts. */
interface Presence {
  cisDocumentsReceived: boolean;
  hasStatementBatch: boolean;
  hasParsedStatement: boolean;
  hasAnswer: boolean;
  hasDeclaration: boolean;
}

/** Widen presence back into the artefact shape the pure module reads. */
function artifactsFrom(presence: Presence): JourneyArtifacts {
  return {
    cisDocumentsReceived: presence.cisDocumentsReceived,
    statementBatchCount: presence.hasStatementBatch ? 1 : 0,
    parsedStatementCount: presence.hasParsedStatement ? 1 : 0,
    answerCount: presence.hasAnswer ? 1 : 0,
    declarationCount: presence.hasDeclaration ? 1 : 0,
  };
}

/**
 * The journey rail inside the calculator.
 *
 * TWO FEEDERS, ONE RAIL. Pre-capture there is no lead, so the rail runs on the
 * step alone: that is the calculator's first screen, and it is where the whole
 * "it is only six stops" reassurance has to land. Once a `leadId` exists the
 * artifacts are fetched, and `furthestPosition` takes the later of the two, so
 * revisiting an earlier step never walks the rail backwards.
 *
 * ONE FETCH, ON MOUNT, NEVER POLLED, and it re-runs only when the lead id
 * changes: the step changing does not need fresh counts.
 *
 * NO LOADING STATE, deliberately. A skeleton that resolves to nothing is a
 * flash of a promise we may not be able to keep.
 */
export function JourneyRailClient({
  leadId,
  step,
  formReachable,
}: {
  leadId: string | null;
  step: Step;
  formReachable: boolean;
}) {
  const [knowledge, setKnowledge] = useState<JourneyKnowledge>({
    kind: "no_lead",
  });

  useEffect(() => {
    if (!leadId) {
      setKnowledge({ kind: "no_lead" });
      return;
    }

    // `cancelled` rather than an AbortController: the request is tiny and the
    // only thing that must not happen is a setState after unmount.
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch("/api/case/progress", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // In the BODY, not the URL. A lead id in a query string would land in
          // edge logs and in the document URL's neighbourhood for no gain.
          body: JSON.stringify({ leadId }),
        });
        if (!response.ok) {
          if (!cancelled) setKnowledge({ kind: "unreadable" });
          return;
        }
        const body = (await response.json()) as { presence?: Presence | null };
        if (cancelled) return;
        setKnowledge(
          body?.presence
            ? { kind: "known", artifacts: artifactsFrom(body.presence) }
            : { kind: "unreadable" },
        );
      } catch {
        // Nothing to log from a customer's browser.
        if (!cancelled) setKnowledge({ kind: "unreadable" });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [leadId]);

  const position = furthestPosition(
    positionFromStep(step),
    knowledge.kind === "known"
      ? positionFromArtifacts(knowledge.artifacts)
      : null,
  );

  const stations = journeyStationsFrom(knowledge, position, { formReachable });
  if (!stations) return null;

  return <JourneyRail stations={stations} />;
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run components/journey/JourneyRailClient.test.tsx`
Expected: PASS.

⚠️ **`app/api/case/progress/route.test.ts` EXISTS and asserts `stage`.** It must be rewritten, not skipped: every assertion reading `body.stage` becomes one reading `body.presence`, and the "counts could not be read" case asserts `presence: null` rather than `stage: null`. Keep its existing cases intact (the uuid guard returning 400, the lead id never appearing in the URL, null on an unreadable read); only the field under assertion changes.

⛔ Do not "fix" a red route test by reverting the route. The spec replaced the three-value stage with station presence deliberately.

Run: `npx vitest run app/api/case/progress/route.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add app/api/case/progress/route.ts components/journey/JourneyRailClient.tsx components/journey/JourneyRailClient.test.tsx
/usr/bin/git commit -m "feat(journey): serve station presence and feed the rail in the calculator"
```

---

### Task 6: Mount on the server pages, delete CaseProgress and the stage model

> **Runs AFTER Task 5.** `DoneCaseProgress` imports both `CaseProgress` and `lib/case-status/progress.ts`, and this task deletes both, so the calculator task must have removed `DoneCaseProgress` first. Reordered on 2026-09-14 after the pre-flight scan: the original order left a broken tree at a step whose stated expectation was `typecheck` exit 0.

**Files:**
- Modify: `app/upload/[token]/page.tsx`
- Modify: `app/upload/[token]/questions/page.tsx`
- Modify: `app/dashboard/questions/page.tsx`
- Modify: `app/estimate/[token]/page.tsx`
- Modify: `lib/case-status/progress.ts`
- Delete: `components/upload/CaseProgress.tsx`

**Interfaces:**
- Consumes: `JourneyRail` (Task 3), `journeyStationsFrom` / `positionFromArtifacts` (Task 1), `loadCaseArtefacts` (Task 2).
- Produces: nothing new.

- [ ] **Step 1: Find every test that absorbed the old copy**

Run: `rtk proxy grep -rn "CaseProgress\|awaiting_documents\|documents_received\|We've got your documents" app components lib test`

Precedent: when the Base UI button role was fixed, 19 tests had absorbed the wrong role, four of them by asserting its absence. Write down every hit before changing anything, and revisit the list at the end of this task.

- [ ] **Step 2: Replace the mount on `/upload/[token]`**

In `app/upload/[token]/page.tsx`, swap the import and the render. The page already resolves `stage`; replace that with stations:

```tsx
import { JourneyRail } from "@/components/journey/JourneyRail";
import {
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
```

Replace the `stage` derivation:

```tsx
const artifacts = progressLeadId
  ? await loadCaseArtefacts(progressLeadId)
  : null;
// `unreadable` when a lead exists but the counts failed, so the rail draws
// nothing rather than claiming we are still waiting for documents.
const knowledge = progressLeadId
  ? artifacts
    ? ({ kind: "known", artifacts } as const)
    : ({ kind: "unreadable" } as const)
  : ({ kind: "no_lead" } as const);
const stations = artifacts
  ? journeyStationsFrom(knowledge, positionFromArtifacts(artifacts), {
      formReachable: PAPER_POST_FLOW_ENABLED,
    })
  : null;
```

And the render, keeping its position above the forms:

```tsx
{stations && (
  <div className="mb-10">
    <JourneyRail stations={stations} />
  </div>
)}
```

`ParseProgressList` stays exactly where it is, below. Summary before detail: the same order the file already documents.

- [ ] **Step 3: Mount on the three other pages**

`app/upload/[token]/questions/page.tsx` and `app/dashboard/questions/page.tsx` and `app/estimate/[token]/page.tsx` each already resolve a `leadId`. Add the same three lines (`loadCaseArtefacts`, knowledge, `journeyStationsFrom`) and render `<JourneyRail stations={stations} />` at the top of the page's content section, immediately inside the wrapper that holds the heading.

On `/dashboard/questions` the session supplies the lead rather than a token; use the `leadId` that page already has.

- [ ] **Step 4: Repoint CheckingNotice**

`app/dashboard/questions/page.tsx` reuses `CASE_STAGE_COPY.checking` for its `CheckingNotice`. Point it at the station copy instead:

```tsx
import { JOURNEY_STATION_COPY } from "@/lib/journey/stations";

function CheckingNotice() {
  const { caption } = JOURNEY_STATION_COPY.ai_review;
  return (
    <Card>
      <CardHeader>
        <CardTitle>We're going through your statements</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        <p>{caption}</p>
      </CardContent>
    </Card>
  );
}
```

- [ ] **Step 5: Delete the old component and the dead stage model**

```bash
/usr/bin/git rm components/upload/CaseProgress.tsx
```

In `lib/case-status/progress.ts`, delete `CaseStage`, `CASE_STAGES`, `caseStageFrom`, `CaseStageCopy`, `CASE_STAGE_COPY`, `nextStepLine` and `CaseArtefacts`. If nothing remains, delete the file and its test:

```bash
/usr/bin/git rm lib/case-status/progress.ts lib/case-status/progress.test.ts
```

- [ ] **Step 6: Prove nothing still imports the deleted names**

Run: `npm run typecheck`
Expected: exit 0. A missed importer is a compile error here, which is the point of deleting rather than deprecating.

- [ ] **Step 7: Run the full suite and read the suite count**

Run: `npx vitest run --reporter=json --outputFile=/tmp/vitest-journey.json`
Run: `node -e "const r=require('/tmp/vitest-journey.json');console.log('suites failed:',r.numFailedTestSuites,'tests failed:',r.numFailedTests)"`

Expected: both zero. **Read `numFailedTestSuites`, not the printed pass count.** Deleting two components is precisely how a suite crashes on a dead import while the terminal summary still looks green.

- [ ] **Step 8: Commit**

```bash
/usr/bin/git add -A
/usr/bin/git commit -m "feat(journey): show the rail on every server page and retire the case panel"
```

---

### Task 5: Mount in the calculator, delete DoneCaseProgress

> **Runs BEFORE Task 6**, which appears above it in this document. `DoneCaseProgress` is the last consumer of `CaseProgress` besides `/upload/[token]`, and removing it needs an edit to `Calculator.tsx` that only this task makes. Task 6 then deletes `CaseProgress` and the stage model with nothing left importing them.

**Files:**
- Modify: `components/Calculator.tsx`
- Delete: `components/calculator/DoneCaseProgress.tsx`, `components/calculator/DoneCaseProgress.test.tsx`

**Interfaces:**
- Consumes: `JourneyRailClient` (Task 4).
- Produces: nothing new.

- [ ] **Step 1: Mount the rail at the top of the Card**

In `components/Calculator.tsx`, immediately after the opening `<Card ...>` tag and before `{step === "input" && (`:

```tsx
{/* THE WHOLE JOURNEY, FROM THE FIRST SCREEN. Gabriel, 11 Sep 2026: a train
    station map, so a subbie can see how close they are and the job looks less
    daunting. It starts on the input step deliberately, before any engagement,
    because the reassurance only works if the shape is visible before they
    commit.

    It draws nothing on the `vat` and `region` gates: those are dead ends, not
    stops on the line, and a rail promising more would contradict the screen.

    Summary before detail: `ParseProgressList` renders below this on the two
    upload steps, matching /upload/[token]'s order. */}
<div className="mb-6">
  <JourneyRailClient
    leadId={leadId ?? null}
    step={step}
    // The form station is absent, not greyed, when it cannot be reached: the
    // same two conditions that gate the declaration and prepare_return blocks
    // further down this file.
    formReachable={
      (paperPostEnabled ?? false) && !estimate?.expensesWereDefaulted
    }
  />
</div>
```

Add the import beside the others:

```tsx
import { JourneyRailClient } from "@/components/journey/JourneyRailClient";
```

- [ ] **Step 2: Replace the done screen's progress panel**

The `DoneStep` receives a `progress` node holding `<DoneCaseProgress>` above `<ParseProgressList>`. The rail is now at the top of the Card and covers the summary, so remove `DoneCaseProgress` from that node and leave `ParseProgressList`:

```tsx
progress={
  leadId ? (
    <div className="space-y-4">
      <ParseProgressList leadId={leadId} />
    </div>
  ) : undefined
}
```

Update the comment above it: the coarse stage now lives at the top of the Card, and this node is the per-file detail alone.

- [ ] **Step 3: Delete the superseded component**

```bash
/usr/bin/git rm components/calculator/DoneCaseProgress.tsx components/calculator/DoneCaseProgress.test.tsx
```

- [ ] **Step 4: Run the calculator tests**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: PASS. If a test asserts the done screen shows "we've got your documents", that copy now comes from the rail at the top of the Card, so the assertion still holds but its position has moved. Update any test that asserts the panel's position rather than its presence.

- [ ] **Step 5: Run the full suite and read the suite count**

Run: `npx vitest run --reporter=json --outputFile=/tmp/vitest-journey.json`
Run: `node -e "const r=require('/tmp/vitest-journey.json');console.log('suites failed:',r.numFailedTestSuites,'tests failed:',r.numFailedTests)"`

Expected: both zero.

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add -A
/usr/bin/git commit -m "feat(journey): show the rail through the calculator and retire the done panel"
```

---

### Task 7: Verify and open the PR

**Files:** none changed unless a check fails.

- [ ] **Step 1: Install, because the worktree has no node_modules**

Run: `npm ci`
Expected: success. If it fails blaming jsdom, the shell is on the wrong Node: `.nvmrc` pins the version, and a failed `npm ci` leaves a stale `node_modules` so later checks run green against OLD versions. Fix the Node version before continuing.

- [ ] **Step 2: Run the checks, one at a time**

Run: `npm test`
Expected: exit 0.

Run: `npm run typecheck`
Expected: exit 0. Run it ALONE: `tsc` alongside a backgrounded `next build` invents errors by reading `.next/types` mid-write.

Run: `npm run build`
Expected: exit 0.

Run: `npm run check:no-em-dash`
Expected: exit 0.

Run: `npm run lint`
Expected: exit 0.

⚠️ **It will NOT be zero on first run, and that is a known gap in this plan rather than a surprise.** `npm run lint` appears only in this task, so Tasks 1 to 5 were implemented, reviewed and closed without Biome ever running against them. Six formatting errors accumulated in the files Tasks 1 to 3 created, all of them Biome disagreeing about how a long `Record` literal is indented. None is a logic defect.

Run `npm run lint:fix` (Biome `check --write`), re-run `npm run lint` to confirm exit 0, then re-run `npm test` to confirm the formatting pass changed no behaviour, and commit the result on its own:

```bash
/usr/bin/git add -A
/usr/bin/git commit -m "style: apply Biome formatting to the journey rail files"
```

⛔ Do not hand-edit formatting, and do not let `lint:fix` sweep files this branch never touched. Check the diff before committing: if it reformats code unrelated to this feature, stage only the journey files.

Trust the exit codes, not RTK's summary lines: it has printed "No errors found" for a `tsc` run with two real errors. Use `rtk proxy <cmd>` if a result looks wrong.

- [ ] **Step 3: Check the rail against the real screens**

Run: `npm run dev`

Walk the journey and confirm, at minimum:
1. The input screen draws the rail with `Estimate` current and five upcoming.
2. Entering a figure at or above £90k reaches the VAT gate and the rail is ABSENT.
3. The done screen draws the rail once, at the top of the Card, with `ParseProgressList` below it and no second set of circles anywhere.
4. `/upload/[token]` draws one rail and no `CaseProgress`.

Kill the dev server before staging anything: `next dev` appends a block to `CLAUDE.md`, so check `git status` and restore the file if it was touched.

- [ ] **Step 4: Open the PR**

```bash
/usr/bin/git push -u origin feature/journey-progress-rail
```

Open a PR into `develop`. **The PR title IS the squashed commit message** and must be a Conventional Commit:

`feat(journey): show a six station progress rail across the whole journey`

Body: what it replaces, the four decisions and who made them, and the three honesty constraints (the form station never reports done, a failed read draws nothing, an unreachable station is absent). End with:

```
🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

---

## Self-Review

**Spec coverage.** Every section of the spec maps to a task: station model and four states (Task 1), artefact extension (Task 2), the component and its accessibility rules (Task 3), the two feeders and the route's no-counts rule (Task 4), the four server mounts plus deletion of `CaseProgress` (Task 5), the calculator mount plus deletion of `DoneCaseProgress` (Task 6), and the three named repo traps plus the pre-PR gauntlet (Tasks 5, 6, 7).

**One deliberate refinement against the spec.** The spec said the route would "return the six station states". It returns artefact PRESENCE instead, because the client holds a step position the server cannot know and `furthestPosition` has to combine the two. Presence preserves the route's existing no-counts rule, which resolved states would also have done, so nothing is weakened: the rule was "no counts", and booleans are not counts.

**Type consistency.** `JourneyArtifacts` is the single artefact shape, produced by `loadCaseArtefacts` in Task 2 and consumed in Tasks 1 and 4. `CaseArtefacts` is deleted rather than left as a second shape. `journeyStationsFrom`, `positionFromArtifacts`, `positionFromStep`, `furthestPosition` and `journeyCaption` keep the same names and signatures in every task that references them.

**Known risk to flag at review, not to solve here.** Today is campaign 3's launch Monday. This changes the first screen of the funnel that is about to carry paid traffic. Step 3 of Task 7 is the check that matters most, and holding the merge until after the campaign is switched on is a reasonable call for Gabriel to make.
