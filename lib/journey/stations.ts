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

/**
 * How a station is opened, when it can be opened at all.
 *
 * ONE SHAPE, BECAUSE THE TOKEN IS THE ONLY CREDENTIAL LEFT. A rail is only ever
 * drawn on a tokenised page, where the token is already in the URL, so a
 * station is a plain path and an anchor costs nothing. There was a second
 * `resume` shape describing a POST to /upload/resume for the calculator, which
 * held a lead id instead; Stage 1 removed the lead id from the browser and that
 * route with it, leaving the shape with no producer and no destination.
 *
 * ⛔ THE SHAPE IS PLAIN DATA, AND THAT IS LOAD-BEARING. JourneyRail is
 * rendered by Server Components; a handler here would throw at render as the
 * masked React error #441, which neither tsc nor the jsdom suite can see.
 */
export type JourneyStationNav = { kind: "href"; href: string };

/**
 * Where the rail is being drawn, and therefore what it may link to.
 *
 * `here` is the station whose own page is being drawn, so the rail does not
 * offer a link to the page the reader is already on.
 *
 * A one-member union on purpose: the discriminant keeps every call site honest
 * about which credential it is handing over, and a second credential would be
 * added here rather than by widening the object.
 */
export type JourneyNavSource = {
  kind: "token";
  token: string;
  here: JourneyStation;
};

/** What we actually hold for this lead. Counts, never contents. */
export interface JourneyArtifacts {
  /** Either arrival marker: `submitted_at` or `statements_received_at`. */
  cisDocumentsReceived: boolean;
  statementBatchCount: number;
  /**
   * Proposals categorisation has produced for this lead.
   *
   * ⛔ NOT A COUNT OF PARSED FILES, AND THAT DISTINCTION IS THE WHOLE POINT.
   * `parsed_statements` carries a row for a FAILED parse too, so counting it
   * advanced this station the moment a document could not be read, reporting a
   * subbie as being on the questions step while their statements were still
   * being processed and there was nothing to ask them.
   */
  proposalCount: number;
  /** Terminal review with no proposals, for example when every failed file was held. */
  statementReviewCompleted?: boolean;
  answerCount: number;
  declarationCount: number;
  /**
   * The subbie said they have no CIS statements to send.
   *
   * ⛔ NOT AN ARTEFACT, AND DELIBERATELY NOT READ BY `hasArtifact`. It advances
   * the POSITION so a skip is durable across visits, while the rail still draws
   * `passed_without_sending` rather than `done`, because claiming we hold
   * statements the subbie told us do not exist is the one thing the four-state
   * rail was built to prevent.
   */
  cisSkipped: boolean;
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
  /**
   * Whether THIS station's own artefact is present, resolved for every station
   * including the current one.
   *
   * ⚠️ THE CURRENT STATION IS THE POINT. A position can run ahead of the
   * artefacts in three reachable ways — `positionFromArtifacts` returns the
   * station AFTER the furthest one passed, so one answered question lands on
   * `form`; a RECORDED CIS SKIP passes the CIS station with nothing to show for
   * it; and the `done` step used to map to `ai_review` whatever was skipped
   * (that third one is now historical: Stage 1 removed the calculator's `done`
   * step, so no arm of `positionFromStep` reaches `ai_review` any more) — and
   * the caption must describe what we actually hold rather than where the
   * subbie has got to. Without this the rail told a subbie who skipped every upload
   * that their documents were "safe with us", and told one who answered a
   * single card that their return was ready to print.
   */
  artifactPresent: boolean;
  /** Render CIS and bank as two evidence markers under one Documents label. */
  groupedWithNext?: boolean;
  /**
   * How to open this station, when it has a page and the reader may go there.
   *
   * Absent on most stations and on every surface that passes no nav source, so
   * a rail stays a read-only indicator unless a caller opts in.
   */
  nav?: JourneyStationNav;
}

export interface JourneyStationCopy {
  /** The circle's label. Always rendered. */
  label: string;
  /** What is true while this station is current AND its artefact is present. */
  caption: string;
  /**
   * What to say while this station is current but its artefact has NOT arrived.
   *
   * `null` means the ordinary caption is already true in that state, which is
   * the case for every station whose caption is an INSTRUCTION ("send us your
   * CIS statements") rather than a CLAIM about something we hold. Required
   * rather than optional so the Record below still makes a missing station a
   * compile error.
   */
  pendingCaption: string | null;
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
 * `ai_review` carries the wording the retired `CaseProgress` panel showed for
 * its "checking" stage, so the reassurance Aaron asked for on 3 July 2026
 * survives the panel's removal.
 *
 * ⚠️ TWO CAPTIONS PER STATION, NOT ONE. See `pendingCaption` below: a station is
 * current from the POSITION, which can run ahead of what we hold, so any caption
 * that CLAIMS something needs a second sentence for when the claim is not yet
 * true.
 */
export const JOURNEY_STATION_COPY: Record<JourneyStation, JourneyStationCopy> =
  {
    estimate: {
      label: "Estimate",
      caption:
        "Answer one question and we'll show you what your refund could be worth.",
      // No pending wording, deliberately: this caption is an INSTRUCTION, so it
      // is already true with nothing in hand. Same for the three below.
      pendingCaption: null,
      awaitsUs: false,
    },
    cis_documents: {
      label: "CIS documents",
      caption:
        "Send us your CIS statements for the tax year. You can come back to this link at any time: nothing is lost if you stop halfway.",
      pendingCaption: null,
      awaitsUs: false,
    },
    bank_documents: {
      label: "Bank documents",
      caption:
        "Send us your bank statements. You can come back to this link at any time: nothing is lost if you stop halfway.",
      pendingCaption: null,
      awaitsUs: false,
    },
    ai_review: {
      label: "AI review",
      // The wording the retired panel used for its "checking" stage. It says
      // what WE are doing, so it is also honest above a page still asking the
      // subbie questions, which the old "you don't need to do anything else for
      // now" was not.
      caption:
        "We're working out which payments count towards your refund. If anything needs a decision only you can make, we'll come and ask you.",
      // ⚠️ CLAIMS NOTHING IS HELD. This renders both when a subbie skipped every
      // upload step (the `done` step maps here regardless) and when documents
      // have arrived but nothing is parsed yet, so it must be true of both.
      pendingCaption:
        "We'll start checking as soon as your statements are with us.",
      awaitsUs: true,
    },
    questions: {
      label: "Questions",
      caption:
        "There are a few things only you can tell us. Answer them and we'll finish working out your figure.",
      pendingCaption: null,
      awaitsUs: false,
    },
    // ⛔ NO FILING INSTRUCTION HERE, IN EITHER CAPTION. The rail says where
    // someone stands; it has no idea whether they have paid, and Stage 4 put a
    // WATERMARKED preview on the page it is drawn beside. Both captions used to
    // be false, in opposite directions:
    //
    //  - the old pending wording ("we'll have your return ready to print once
    //    everything's answered") renders on `/upload/<token>/return`, where the
    //    figure gate guarantees everything IS answered and the return is on
    //    screen in front of them;
    //  - the old caption ("ready to check, print, sign and post") renders for
    //    anyone with a declaration on record, which on that same page sits
    //    directly above a document stamped `PREVIEW: not for filing` — telling
    //    an unpaid reader to do the one thing the watermark exists to prevent.
    //
    // The instruction belongs on the page that knows whether the document is
    // the preview or the real pack. What is left here is positional, and each
    // sentence is true in every state that produces it: mid-questions (ONE
    // answered question already puts the position here, since
    // `positionFromArtifacts` returns the station AFTER the furthest artefact),
    // on the unpaid preview, after authorising, and after declaring.
    form: {
      label: "Form",
      // Reached only with `declarationCount > 0`, and a declaration is the
      // subbie's own confirmation that the return is accurate — so this claims
      // exactly the artefact the station is keyed on and nothing beyond it.
      caption:
        "The last step is your Self Assessment return. You've confirmed yours is accurate.",
      // Claims nothing about what we hold, so it is safe wherever the position
      // has run ahead of the artefacts.
      pendingCaption:
        "The last step is your Self Assessment return, put together from the answers you give us.",
      awaitsUs: false,
    },
  };

/**
 * Whether this station's own artefact is present.
 *
 * Named `hasArtifact` rather than `artifactPresent` only so it cannot shadow
 * `JourneyRailModel.artifactPresent`, the field it populates.
 *
 * ⚠️ EXPORTED SO ADMIN SHARES IT (lib/journey/lead-journey.ts). A second copy of
 * this mapping is how the admin view and the customer rail start disagreeing
 * about what we hold.
 */
export function hasArtifact(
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
      return a.proposalCount > 0 || a.statementReviewCompleted === true;
    case "questions":
      return a.answerCount > 0;
    case "form":
      return a.declarationCount > 0;
  }
}

/**
 * Whether the subbie is PAST this station, which is wider than holding its artefact.
 *
 * The only station where the two differ is `cis_documents`, and the difference is
 * the recorded skip. Everything else delegates, so a new station cannot forget to.
 */
function stationPassed(
  station: JourneyStation,
  knowledge: JourneyKnowledge,
): boolean {
  if (hasArtifact(station, knowledge)) return true;
  if (station !== "cis_documents") return false;
  return knowledge.kind === "known" && knowledge.artifacts.cisSkipped;
}

/**
 * Where one station's page lives, or null when it has none.
 *
 * ⛔ THE ONE DEFINITION, called by BOTH the rail's `navFor` and the
 * `/upload/[token]` redirector. A second map would drift, and what it would
 * drift about is where a paying customer is sent.
 *
 * `estimate` has no page here because it is where the subbie came from, and
 * returns null rather than a best guess: a caller that cannot be answered should
 * say so. `form` DOES have one as of Stage 4 — `/upload/<token>/return`, the
 * close — but only where that page actually answers, which takes BOTH options
 * below.
 *
 * ⚠️ `cis_documents` MOVES. It is the index page while the stepped journey is
 * off and its own segment while it is on, which is why this takes the flag as an
 * argument rather than importing it: the module stays pure and every caller has
 * to say which world it is in.
 *
 * ⛔ `formReachable` IS REQUIRED, AND NOT MERELY THE RAIL'S BUSINESS. It used to
 * be `journeyStationsFrom`'s option alone, which meant the rail withheld the
 * close correctly while the two callers that route a subbie there — the
 * `/upload/[token]` redirector and the questions step's Next — sent them to a
 * hard 404 the moment `PAPER_POST_FLOW_ENABLED` closed. The close needs the
 * paper-post flag as well as the journey flag (its page gates on both, plus the
 * taxonomy), so one option could never answer for it. Required rather than
 * defaulted for the same reason `journeyStationsFrom`'s is: a caller that
 * forgets it is a compile error, not a silent link to a missing page.
 */
export function stepPathFor(
  station: JourneyStation,
  token: string,
  options: { stepped: boolean; formReachable: boolean },
): string | null {
  const t = encodeURIComponent(token);
  switch (station) {
    case "estimate":
      return null;
    case "cis_documents":
      return options.stepped ? `/upload/${t}/cis` : `/upload/${t}`;
    case "bank_documents":
      return options.stepped ? `/upload/${t}/cis` : `/upload/${t}/bank`;
    case "ai_review":
      // A wait with nothing to open until the stepped journey gives it a page.
      return options.stepped ? `/upload/${t}/review` : null;
    case "questions":
      return `/upload/${t}/questions`;
    case "form":
      // Stage 4's close. Null unless BOTH gates are open, because the page it
      // points at gates on both: `TOKEN_JOURNEY_STEPPED` (the route only exists
      // in the stepped world, exactly like `ai_review`) AND
      // `PAPER_POST_FLOW_ENABLED` (it produces a real SA100/SA103S).
      //
      // ⛔ THE SECOND HALF WAS MISSING UNTIL 16 SEP 2026, and the missing half
      // is the default-closed one. On `stepped` alone this returned a path the
      // close page 404s, so the `/upload/[token]` redirector sent a FINISHED
      // subbie from their only link straight to a dead end. The rail was never
      // affected — `journeyStationsFrom` filters the station out on its own
      // `formReachable` — which is precisely why it went unnoticed here.
      //
      // The taxonomy gate is deliberately NOT a third input: it 404s every
      // station on this journey, so no path this function returns would be
      // reachable and singling `form` out would say something false about the
      // others.
      return options.stepped && options.formReachable
        ? `/upload/${t}/return`
        : null;
  }
}

/**
 * How to open one station, or undefined when it must not be offered.
 *
 * ⚠️ GENERALISED 15 SEP 2026 (FIX 1), BUT NOT UNCONDITIONALLY. This used to
 * withhold a link only for `questions` specifically, reasoning that
 * /upload/[token]/questions 404s while EXPENSE_TAXONOMY_SIGNED_OFF is false,
 * and again while nothing has been derived to ask — so linking it from a rail
 * whose position has not reached it sent a subbie into a 404 from the one
 * surface that is meant to reassure them. That reason is UNCONDITIONAL on
 * `stepped`: the taxonomy gate 404s regardless of the journey flag, so
 * `questions` withholds its ahead-link in both worlds, exactly as before.
 *
 * The new, wider reason is different: `step-guard.ts`'s
 * `redirectTargetForStep` bounces a request for a station ahead of the
 * position straight back to it, so advertising ANY such station in the rail
 * offers a destination the guard refuses. But that guard is only ever
 * INVOKED while `stepped` is true — every page that calls it gates on
 * `TOKEN_JOURNEY_STEPPED` first (`cis` and `review` 404 outright otherwise;
 * `bank` and `questions` check the flag alongside `artifacts`). While
 * unstepped, no page redirects on position at all, so there is nothing here
 * for the rail to be advertising falsely, and withholding the link anyway
 * would silently regress the one-page (flag-off) journey's own working rail
 * for no protective reason. So the general rule is gated on `stepped`;
 * `questions`'s own 404 reason is not, because it is independent of it.
 *
 * `bank_documents` is the one station the guard never bounces even while
 * stepped (it is always servable — see `redirectTargetForStep`'s own doc
 * comment), but the rail still withholds its link when it is ahead of the
 * position: this rule is about what the rail ADVERTISES, not about what the
 * guard would do if followed, and a subbie's own primary control (the page's
 * "Next" button, or the CIS step's skip button) is what carries them there
 * instead.
 */
function navFor(
  station: JourneyStation,
  position: JourneyStation,
  source: JourneyNavSource | undefined,
  stepped: boolean,
  formReachable: boolean,
): JourneyStationNav | undefined {
  if (!source) return undefined;
  // `formReachable` is belt and braces here rather than the live rule:
  // `journeyStationsFrom` has already filtered `form` out of the station list
  // when it is unreachable, so this is never called for it in that state. It is
  // passed anyway because the option is required, and because a rail that drew
  // the station would otherwise get a link to a 404 out of the one helper that
  // exists to prevent that.
  const href = stepPathFor(station, source.token, { stepped, formReachable });
  if (!href) return undefined;
  const currentHref = stepPathFor(source.here, source.token, {
    stepped,
    formReachable,
  });
  // CIS and bank remain separate evidence in the model but share one page in
  // the stepped journey. Neither half should link back to the page already open.
  if (currentHref === href) return undefined;
  const ahead =
    JOURNEY_STATIONS.indexOf(station) > JOURNEY_STATIONS.indexOf(position);
  if (ahead && (stepped || station === "questions")) {
    return undefined;
  }
  // No self-link: this is the page being drawn.
  if (source.here === station) return undefined;
  return { kind: "href", href };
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
  options: {
    formReachable: boolean;
    // Required, not optional with a default: a caller that forgets it is a
    // compile error, not a silently unstepped rail.
    stepped: boolean;
    /**
     * The station whose own page is being drawn, when one is.
     *
     * ⚠️ TWO QUESTIONS, NOT ONE, AND THEY HAVE DIFFERENT ANSWERS. `position`
     * answers "how far has this case got", which drives done / upcoming and
     * must stay monotone so the rail never walks backwards. `here` answers
     * "which page is the reader looking at", which drives the current marker.
     * Collapsing them is what lit "Bank documents" while a subbie stood on the
     * CIS page, having sent their bank statements earlier (Gabriel, staging,
     * 16 Sep 2026).
     *
     * Absent on the calculator's rail, which has no page of its own on the
     * line; there the position IS the answer to both, and the behaviour is
     * unchanged.
     */
    here?: JourneyStation;
    nav?: JourneyNavSource;
  },
): JourneyRailModel[] | null {
  if (knowledge.kind === "unreadable") return null;
  if (!position) return null;

  const stations = JOURNEY_STATIONS.filter(
    (s) => s !== "form" || options.formReachable,
  );

  // A `form` position with the form closed would index to -1 and mark every
  // station upcoming. Clamp to the last station we are actually drawing.
  const raw = stations.indexOf(position);
  const reached = raw === -1 ? stations.length - 1 : raw;

  // Same clamp, same reason: a `here` we are not drawing (the form, with the
  // form closed) falls back to the reached position rather than marking
  // nothing current.
  const rawHere = options.here ? stations.indexOf(options.here) : -1;
  const current = rawHere === -1 ? reached : rawHere;

  return stations.map((station, i) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    state:
      // ⛔ ARTEFACT FIRST, POSITION SECOND, AND THE ORDER IS THE WHOLE RULE.
      // `passed_without_sending` means "the subbie SKIPPED this", drawn as a
      // dashed hollow bar, so it may only ever be reached by a station the
      // position is genuinely PAST. `positionFromArtifacts` returns the station
      // AFTER the furthest one passed, so the station sitting exactly at
      // `reached` normally holds nothing: an `i <= reached` test marked it
      // skipped, which told a subbie standing on the CIS page that they had
      // skipped Bank documents when they simply had not got there yet.
      //
      // Reading the artefact before the position also answers the clamped case
      // (every artefact in, so `reached` lands ON a held station) without a
      // second branch, and it cannot swallow a real skip: a recorded CIS skip
      // moves the position without producing an artefact, so that station still
      // falls through to `passed_without_sending`.
      i === current
        ? "current"
        : hasArtifact(station, knowledge)
          ? "done"
          : i < reached
            ? "passed_without_sending"
            : "upcoming",
    // Resolved for EVERY station, the current one included — `journeyCaption`
    // reads it off the current entry to decide whether the sentence it is about
    // to show is true.
    artifactPresent: hasArtifact(station, knowledge),
    ...(options.stepped && station === "cis_documents"
      ? { groupedWithNext: true }
      : {}),
    // `position` is non-null past the guard above, so the questions gate has a
    // real position to compare against.
    nav: navFor(
      station,
      position,
      options.nav,
      options.stepped,
      options.formReachable,
    ),
  }));
}

/**
 * Where the artefacts say they are: the station AFTER the furthest one the
 * subbie has PASSED, clamped to the last. This is the direct generalisation of
 * `caseStageFrom`.
 *
 * ⚠️ "Passed" is deliberately WIDER than "holds an artefact", and the gap is
 * the whole of the recorded CIS skip: a subbie who told us they have no CIS
 * statements has passed that station without producing anything. That is why
 * this reads `stationPassed` and `journeyStationsFrom` still reads
 * `hasArtifact` — the position may advance on a decision, but nothing may claim
 * we hold a document on the strength of one.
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
    // `stationPassed`, not `hasArtifact`: a recorded CIS skip is wider than the
    // station's own artefact, and it must still move the position on so a
    // subbie who said "no CIS documents" is not stuck showing as current on the
    // CIS station forever.
    if (stationPassed(station, knowledge)) {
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
 *
 * Stage 1 narrowed `Step` to the five pre-capture steps — everything past
 * "capture" (CIS/bank-statement upload, done, file-help, the box guide, the
 * declaration gate, the paper-post form) now lives only behind the tokenised
 * /upload/[token] link, so this switch no longer has arms for them.
 */
export function positionFromStep(step: Step): JourneyStation | null {
  switch (step) {
    case "input":
    case "result":
    // Capture is the end of the estimate rather than a station of its own.
    case "capture":
      return "estimate";
    // The out-of-scope gates are dead ends rather than stops on the line, and a
    // rail suggesting there is more to come is the opposite of what they say.
    case "vat":
    case "region":
      return null;
  }
}

/**
 * The later of two positions. Artefacts win, so the rail never goes backwards.
 *
 * Each of the three tokenised station pages combines the station it IS with the
 * position its artefacts imply, so a subbie who opens `/upload/<token>` after
 * answering their questions still sees the questions station marked done rather
 * than watching the rail run backwards to the first document step.
 */
export function furthestPosition(
  a: JourneyStation | null,
  b: JourneyStation | null,
): JourneyStation | null {
  if (!a) return b;
  if (!b) return a;
  return JOURNEY_STATIONS.indexOf(a) >= JOURNEY_STATIONS.indexOf(b) ? a : b;
}

/**
 * The caption for the CURRENT station, chosen from that station's resolved
 * truth rather than from its position.
 *
 * ⚠️ TAKES THE WHOLE MODEL, NOT THE STATION ID, and that is the fix rather than
 * an ergonomic flourish. A position can run ahead of the artefacts, so a
 * caption keyed on position alone asserted things the artefacts contradicted:
 * "they're safe with us" to a subbie who skipped every upload, and "your return
 * is ready to print" off a single answered card.
 *
 * Two separate sentences rather than an interpolated one: a null timeframe must
 * leave grammatical copy behind, not a dangling "we'll be back to you in .".
 * `CASE_RESPONSE_TIME` is null until Aaron sets it, and the UI renders his
 * phrase verbatim.
 *
 * ⚠️ THE TURNAROUND IS GATED ON THE ARTEFACT TOO. "We usually come back to you
 * in a few working days" under a station where nothing has arrived is the same
 * class of untruth as the caption it would follow.
 */
export function journeyCaption(
  entry: JourneyRailModel,
  responseTime: string | null,
): string {
  const { caption, pendingCaption, awaitsUs } =
    JOURNEY_STATION_COPY[entry.station];
  if (!entry.artifactPresent) return pendingCaption ?? caption;
  if (!responseTime || !awaitsUs) return caption;
  return `${caption} We usually come back to you ${responseTime}.`;
}
