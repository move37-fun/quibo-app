// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  // Whether the stepped journey is on — false is the shipped default, so
  // every existing test above runs against exactly that world unless a test
  // below opts in.
  stepped: false,
  /**
   * `PAPER_POST_FLOW_ENABLED`, which the `form` station needs ALONGSIDE
   * `stepped`: `/upload/<token>/return` gates on both, so a redirect chosen on
   * the journey flag alone sent a finished subbie to a hard 404 (fixed 16 Sep
   * 2026). Default FALSE, matching the unset env this suite runs under.
   */
  paperPost: false,
  // Shape matches `JourneyArtifacts` (lib/journey/stations.ts) — the six-station
  // rail's own counts, superseding the narrower three-field `CaseArtefacts`.
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  } as {
    cisDocumentsReceived: boolean;
    statementBatchCount: number;
    proposalCount: number;
    answerCount: number;
    declarationCount: number;
  } | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
// `redirect()` throws in real Next, exactly like `notFound()`, so the test can
// tell "redirected" apart from "rendered" the same way it already does for
// not-found — and the spy lets a test assert WHERE it redirected to, not just
// that it did.
const redirectSpy = vi.hoisted(() =>
  vi.fn((_href: string) => {
    throw new Error("NEXT_REDIRECT");
  }),
);

vi.mock("next/navigation", () => ({ notFound, redirect: redirectSpy }));

// The flag itself: a getter so a test can flip it with `state.stepped = true`
// after this module has already been imported, the same pattern used for
// EXPENSE_TAXONOMY_SIGNED_OFF in app/upload/[token]/questions/page.test.tsx.
vi.mock("@/config/token-journey", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/token-journey")>();
  return {
    ...actual,
    get TOKEN_JOURNEY_STEPPED() {
      return state.stepped;
    },
  };
});

vi.mock("@/config/paper-post", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/paper-post")>();
  return {
    ...actual,
    get PAPER_POST_FLOW_ENABLED() {
      return state.paperPost;
    },
  };
});

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    // The progress panel resolves the lead through THIS method rather than
    // resolveToken, because it must work for a `used` token too — the subbie
    // most in need of "where is my case?" is the one who has already submitted.
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

// Counts only. `null` is the "couldn't read them" case, which must render NO
// panel rather than a default one that would read as "we lost your documents".
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));

// The station-visit door: records that a lead opened this page, independent of
// any artefact it may go on to create.
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

// The page's chrome is irrelevant here and drags in fonts/links; stub it out so the
// test speaks only to which upload surfaces are offered.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
// ⚠️ THE FILES-ONLY FORM, NOT THE IDENTITY-BEARING ONE. This page led with
// `CisUploadForm` (UTR, NI, date of birth) until 10 Sep 2026; identity moved to
// prepare-return, after payment, so the page now takes CIS FILES with no identity and
// without spending the token. `CisUploadForm` still exists for the lead-form journey.
vi.mock("@/components/cis-documents/CisStatementUploadForm", () => ({
  CisStatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="cis-form" data-kind={ownership.kind} />
  ),
}));
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="bank-form" data-kind={ownership.kind} />
  ),
}));
// The consolidated three-zone card this page has rendered since 22 Sep 2026.
// Its `token` is surfaced because the token IS the ownership proof on this door:
// a mock that swallowed it would let the page hand the card nothing with nothing
// failing here.
vi.mock("@/components/upload/DocumentUploadCard", () => ({
  DocumentUploadCard: ({
    token,
    reviewHref,
    bankStatementsReceived,
  }: {
    token: string;
    reviewHref?: string;
    bankStatementsReceived: boolean;
  }) => (
    <fieldset
      aria-label="Document upload"
      data-testid="document-upload-card"
      data-token={token}
      data-review={reviewHref ?? ""}
      data-bank-received={String(bankStatementsReceived)}
    />
  ),
}));
// `nextHref` is surfaced for the same reason the bank page's form mock surfaced
// it: this list owns the ONE onward control on the consolidated page, so a mock
// that dropped the prop would let the page point nowhere undetected.
vi.mock("@/components/upload/ParseProgressList", () => ({
  ParseProgressList: ({ nextHref }: { nextHref?: string | null }) => (
    <div
      data-testid="parse-progress"
      data-next={nextHref === null ? "TERMINAL" : (nextHref ?? "DEFAULT")}
    />
  ),
}));

import { recordStationVisit } from "@/lib/events/station-visit";
import UploadPage from "./page";

async function renderPage() {
  const ui = await UploadPage({ params: Promise.resolve({ token: "tok-1" }) });
  // Returns the render result so a test can query by `data-slot` — the progress
  // panel's ABSENCE is as meaningful as its presence, and absence is only
  // assertable against a container.
  return render(ui);
}

beforeEach(() => {
  state.leadId = "lead-1";
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  state.status = "valid";
  state.stepped = false;
  state.paperPost = false;
  notFound.mockClear();
  redirectSpy.mockClear();
  vi.mocked(recordStationVisit).mockClear();
});

// Each case renders the page fresh; without this the previous render's DOM is still
// mounted and a `queryBy…` assertion for an ABSENT form would find the last one.
afterEach(cleanup);

describe("/upload/[token] — both halves of one link", () => {
  it("offers one card for all three statement families", async () => {
    await renderPage();
    // ⚠️ ONE CARD, NOT A CIS-ONLY FORM. Bank statements were split out to
    // /upload/[token]/bank on 14 Sep 2026, when the rail modelled two document
    // stations. #586 collapsed those into one `documents` station, so the split
    // outlived its reason and left production unable to take bank or credit card
    // statements on the page every captured subbie lands on. Both single-family
    // forms must be absent: either one rendering here means the split is back.
    expect(screen.getByTestId("document-upload-card")).toBeTruthy();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.queryByTestId("bank-form")).toBeNull();
  });

  it("passes the TOKEN ownership proof, never a session one", async () => {
    // The token is the proof on this door. It is resolved server-side into a
    // lead by the routes the card posts to; a session id here would be a second
    // kind of proof on a page that has no session.
    await renderPage();
    expect(
      screen.getByTestId("document-upload-card").getAttribute("data-token"),
    ).toBe("tok-1");
    expect(screen.queryByTestId("bank-form")).toBeNull();
    expect(screen.queryByTestId("cis-form")).toBeNull();
  });

  it("asks for no identity — that moved to prepare-return, after payment", async () => {
    // ⛔ The page used to LEAD with UTR / NI / date of birth, immediately after a
    // subbie had given only their name and phone. Gabriel, 10 Sep 2026: "Save the UTR
    // and National Insurance form for last to help convert users." Every captured
    // subbie now lands here, so that form was the highest-friction question in the
    // product at the highest-intent moment of the journey.
    const { container } = await renderPage();

    expect(container.querySelector('[data-testid="identity-form"]')).toBeNull();
  });

  it("still takes documents once the CIS half has been used", async () => {
    // The behaviour the whole change turns on: single use belongs to the
    // identity-bearing CIS submission, not to the link. A subbie who sent CIS
    // documents last week must still be able to send statements through the link
    // they already have — and since this page carries all three families, the
    // old "we've already got your documents" panel would now shut them out of
    // bank and credit card statements too, not just CIS ones.
    state.status = "used";
    await renderPage();
    expect(screen.getByTestId("document-upload-card")).toBeTruthy();
    expect(screen.queryByText(/already got your documents/i)).toBeNull();
  });

  it("offers nothing once the link has expired", async () => {
    // Expiry is what bounds the repeatable half, so it must close both.
    state.status = "expired";
    const { container } = await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
    // An expired link closes both halves, so it must not invite a subbie on to
    // a page that will only refuse them too.
    expect(container.querySelector('a[href="/upload/tok-1/bank"]')).toBeNull();
  });

  it("gives an expired link a way to reach a human", async () => {
    // ⛔ CLOSING BOTH HALVES MUST NOT MEAN CLOSING EVERY DOOR. The panel told the
    // subbie to "ask Quibo for a fresh one" and rendered nothing to press, on the
    // one screen reached by someone trying to get back into a claim that already
    // holds their documents.
    state.status = "expired";
    const { container } = await renderPage();
    expect(container.querySelector('a[href="/contact"]')).toBeTruthy();
  });

  it("states the real link lifetime, not a stale one", async () => {
    // The copy said "only last a few days", true at the original 72h TTL and never
    // revisited through two widenings (336h on 20 Jul, 2160h on 28 Aug 2026). The
    // sentence now reads the number from config/uploads.ts, so it moves with it.
    state.status = "expired";
    await renderPage();
    expect(
      screen.getByText(
        new RegExp(`links last ${UPLOAD_TOKEN_TTL_DAYS} days`, "i"),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/only last a few days/i)).toBeNull();
  });

  /*
   * ⚠️ THE "already got your documents" PANEL IS GONE, so the test that pinned a
   * /contact link inside it has gone with it rather than being rewritten to pass
   * vacuously. That panel refused a `used` token any upload control at all, which
   * stopped being acceptable when this page became the only place bank and credit
   * card statements can be sent. The rule it enforced — copy that instructs must
   * give the reader a way to act — is unchanged and still pinned on the expired
   * panel, which is the one panel this page still renders, by "gives an expired
   * link a way to reach a human" above.
   */

  it("404s an unknown token rather than revealing anything", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  /**
   * ⛔ THE ONWARD ROUTE IS THE PROGRESS LIST'S STEP GATE, AND THE PATH MUST BE THE
   * QUESTIONS STEP WHILE THE FLAG IS OFF.
   *
   * This replaces an unconditional "Next: send your bank statements" button that
   * existed because bank statements were on a separate page. They are on this one
   * now, so that button would point at the page the reader is already on. What
   * took its place is the same control /upload/[token]/bank handed over before it
   * folded into this page, so the un-stepped journey still ends where it did.
   *
   * ⚠️ ASSERTS THE PATH, NOT MERELY THAT SOMETHING WAS PASSED. `undefined` here
   * would silently fall back to the list's own default anchor, and `null` would
   * declare the list terminal and leave the page with no route onward at all —
   * three states, two of them wrong, and the mock distinguishes all three.
   */
  it("hands the progress list the questions step as its onward route", async () => {
    state.stepped = false;
    await renderPage();
    expect(screen.getByTestId("parse-progress").getAttribute("data-next")).toBe(
      "/upload/tok-1/questions",
    );
  });

  /**
   * ⛔ AND NO `reviewHref`, EVER, FROM THIS PAGE. /review 404s while the flag is
   * off, so navigating there on a successful send would drop a subbie who had
   * just handed over every statement they own onto a missing page.
   */
  it("gives the card no review destination, because /review 404s here", async () => {
    await renderPage();
    expect(
      screen.getByTestId("document-upload-card").getAttribute("data-review"),
    ).toBe("");
  });

  it("marks its own station current and does not link to itself", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('[aria-current="step"]')?.textContent).toContain(
      "Documents",
    );
    expect(rail?.querySelector('a[href="/upload/tok-1"]')).toBeNull();
  });

  it("renders one Documents station without a split bank link", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelectorAll('[data-station="documents"]')).toHaveLength(
      1,
    );
    expect(rail?.querySelector('a[href="/upload/tok-1/bank"]')).toBeNull();
  });

  it("records a Documents station visit for the resolved lead", async () => {
    // The page resolves the lead server-side from the token; the visit must
    // carry that id, never one supplied by the browser.
    await renderPage();

    expect(recordStationVisit).toHaveBeenCalledWith("lead-1", "documents");
  });

  it("records nothing when the token resolves no lead", async () => {
    state.leadId = null;

    await renderPage();

    expect(recordStationVisit).not.toHaveBeenCalled();
  });
});

/**
 * "Where is my case?" — the post-upload gap Aaron raised on 3 Jul 2026.
 *
 * The rail's job is to be truthful about what we hold, so the cases that matter
 * are the ones where it would otherwise say something false. Superseded the
 * three-stage `CaseProgress` panel's own describe block on 2026-09-14 — the
 * `data-slot` moved from `case-progress` to `journey-rail`
 * (components/journey/JourneyRail.tsx), and the copy moved from
 * `CASE_STAGE_COPY` to `JOURNEY_STATION_COPY` (lib/journey/stations.ts).
 */
describe("/upload/[token] — the journey rail", () => {
  it("shows where the case stands on a valid token", async () => {
    // Nothing has arrived yet, so the furthest artefact is the lead itself
    // (`estimate`) and the rail's current station is the next one in line.
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeTruthy();
    expect(
      screen.getByText(/upload your bank statements, plus any cis/i),
    ).toBeTruthy();
  });

  // THE ONE THAT MATTERS MOST. A subbie who has already submitted sees a `used`
  // token — and they are precisely the person returning to ask whether we have
  // forgotten them. Resolving the lead through resolveToken would have shown
  // them nothing at all.
  it("still shows progress after the CIS half has been used", async () => {
    state.status = "used";
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 0,
      answerCount: 0,
      declarationCount: 0,
    };
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeTruthy();
    // Both documents are in; the current station is the next unstarted one —
    // `ai_review`, waiting on us rather than on the subbie.
    //
    // ⚠️ THE PENDING CAPTION, NOT THE ORDINARY ONE, and this fixture is exactly
    // why. `proposalCount` is 0, so ai_review's own artefact is ABSENT:
    // nothing has been read yet. This test used to assert the old "in the queue
    // to be checked" wording, which claimed a queue position we had not yet
    // given anything, and it passed because the caption was chosen from the
    // POSITION rather than from the artefact (fixed 14 Sep 2026).
    //
    // ⛔ AND IT IS THE RIGHT ASSERTION FOR *THIS* PAGE, restored 16 Sep 2026.
    // Task 2 changed it to /send us your cis statements/ on the reasoning that
    // the old wording asserted the bug `here` fixed. That reasoning holds for a
    // stepped PER-STATION page and not for this one: this page redirects away
    // whenever `TOKEN_JOURNEY_STEPPED && artifacts`, so its rail can only ever
    // render with the flag OFF, where there is no one-page-per-station journey
    // and the artefacts are the only honest answer to "where am I". Pinning the
    // caption to the CIS station here tells a returning production subbie who
    // has already sent everything to go and send their CIS statements.
    expect(
      screen.getByText(/as soon as your statements are with us/i),
    ).toBeTruthy();
  });

  it("moves the rail on to Questions once categorisation has produced proposals", async () => {
    // ⚠️ THE TRIGGER IS PROPOSALS, NOT PARSED ROWS, and this test was renamed on
    // 15 Sep 2026 because its old title said the opposite. `ai_review`'s artefact
    // used to be "any `parsed_statements` row exists", which a FAILED parse
    // satisfies, so twelve unreadable card statements advanced a subbie to
    // Questions with nothing to ask them. It now reads `proposalCount`.
    //
    // Once categorisation has produced something, the rail's current station
    // advances past `ai_review` to the next unstarted one: it does not linger on
    // "checking" the way the retired three-stage panel did.
    //
    // ⛔ THE POSITION IS WHAT MOVES IT, because this page passes no `here`. See
    // the previous test: its rail renders only with `TOKEN_JOURNEY_STEPPED` off,
    // where the artefacts are the only honest answer to "where am I".
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 3,
      answerCount: 0,
      declarationCount: 0,
    };
    const { container } = await renderPage();
    expect(screen.getByText(/finish working out your figure/i)).toBeTruthy();
    // The station behind the current one is still marked done, so the rail
    // reports what we hold as well as where the case stands.
    const rail = container.querySelector('[data-slot="journey-rail"]');
    const aiReviewStation = Array.from(rail?.querySelectorAll("li") ?? []).find(
      (li) => li.textContent?.includes("AI review"),
    );
    expect(aiReviewStation?.getAttribute("data-state")).toBe("done");
  });

  // A failed read must render NOTHING. Rendering the first station's copy would
  // read as "we're waiting for your documents" to someone who uploaded last
  // week — strictly worse than an absent rail.
  it("renders NO rail when the counts cannot be read", async () => {
    state.artefacts = null;
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  it("renders no rail on an expired link", async () => {
    state.status = "expired";
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  // No timeframe is configured, so none may appear. Promising a turnaround we
  // have not agreed is the failure mode config/case-status.ts exists to prevent.
  it("promises no turnaround while none has been agreed", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.textContent).not.toMatch(/\b\d+\s*(working )?days?\b/i);
    // And never a figure — this surface has no account behind it.
    expect(rail?.textContent).not.toContain("£");
  });
});

/**
 * The redirector — the whole point of the stepped journey. `/upload/[token]`
 * stops being a screen and becomes the one door that knows where a subbie
 * actually is, but ONLY while `TOKEN_JOURNEY_STEPPED` is on: flag off must
 * still serve today's CIS page exactly as it does above, unchanged.
 */
describe("/upload/[token] — the redirector", () => {
  it("still renders the Documents page while the stepped journey is off", async () => {
    state.stepped = false;
    const { container } = await renderPage();
    // The consolidated heading, not "Send us your CIS documents": this page
    // takes all three families now, so a CIS-only title would be false.
    expect(within(container).getByText(/Send us your paperwork/i)).toBeTruthy();
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("redirects to the CIS step when the artefacts say that is where they are", async () => {
    state.stepped = true;
    // Nothing has arrived yet: the furthest artefact is the lead itself
    // (`estimate`), so the next station in line is `cis_documents` — its OWN
    // page under the stepped journey, not the index the subbie is standing on.
    state.artefacts = {
      cisDocumentsReceived: false,
      statementBatchCount: 0,
      proposalCount: 0,
      answerCount: 0,
      declarationCount: 0,
    };
    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectSpy).toHaveBeenCalledWith("/upload/tok-1/cis");
    // ⛔ THE REDIRECTOR MUST RECORD NO STATION VISIT. A wrong implementation
    // that still redirects correctly but records the visit BEFORE the
    // redirect (or unconditionally) would pass the assertion above and only
    // show up here.
    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  it("redirects a returning subbie straight to the step their artefacts imply", async () => {
    state.stepped = true;
    // Both document stations are in and categorisation has produced
    // proposals, so the furthest artefact is `ai_review` and the next station
    // in line is `questions`.
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 2,
      proposalCount: 2,
      answerCount: 0,
      declarationCount: 0,
    };
    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectSpy).toHaveBeenCalledWith("/upload/tok-1/questions");
    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  it("sends a `form` position to the close, which Stage 4 gave a page", async () => {
    state.stepped = true;
    // BOTH gates, because the close needs both — see the test below for the
    // half that was missing.
    state.paperPost = true;
    // Every artefact including the declaration is in, so `positionFromArtifacts`
    // clamps at `form`. This used to fall back to `/questions` because
    // `stepPathFor("form", …)` returned null; Stage 4's
    // /upload/<token>/return is that page, so the fallback is no longer taken.
    //
    // ⚠️ ARRIVING HERE IS NOT EVIDENCE THE FIGURE IS FINISHED. `answerCount: 1`
    // would put the position at `form` just as well, which is why the close
    // page gates on the figure itself and bounces an unfinished case back to
    // `/questions`. That protection is tested there, not here: this redirector
    // deliberately holds no second copy of it.
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 1,
      answerCount: 4,
      declarationCount: 1,
    };
    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectSpy).toHaveBeenCalledWith("/upload/tok-1/return");
    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  it("falls back to /questions for a `form` position while the PAPER-POST flow is closed", async () => {
    // ⛔ THE DEFECT THIS EXISTS FOR (16 Sep 2026). `/upload/<token>/return` gates
    // on `TOKEN_JOURNEY_STEPPED` AND `PAPER_POST_FLOW_ENABLED`, but this
    // redirector chose its destination on the journey flag alone — so with the
    // default-closed paper-post flag shut, a subbie who had FINISHED was sent
    // from their only link to a hard 404, with no way back. The fallback to
    // `/questions` is what the redirector already does for any station with no
    // page, and it is the honest landing place here too.
    state.stepped = true;
    state.paperPost = false;
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 1,
      answerCount: 4,
      declarationCount: 1,
    };

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
    // ⚠️ ASSERTED AS THE EXACT DESTINATION, not merely "not /return": a
    // redirect to some other wrong page would read identically on screen.
    expect(redirectSpy).toHaveBeenCalledWith("/upload/tok-1/questions");
  });

  it("does NOT redirect an expired token, which has no step to go to", async () => {
    state.stepped = true;
    state.status = "expired";
    const { container } = await renderPage();
    expect(within(container).getByText(/This link has expired/i)).toBeTruthy();
    expect(redirectSpy).not.toHaveBeenCalled();
  });
});
