// @vitest-environment jsdom

/**
 * Tests for the TR2 questions on the prepare-return form.
 *
 * The regression these exist to prevent is silent by construction. Until PR #213 was overruled
 * the form never asked these nine questions at all — the generator answered "No" to eight of
 * them on the subbie's behalf, and the resulting return rendered perfectly. So the assertions
 * here are about the ABSENCE of a default and the refusal to submit without one, neither of
 * which looks broken on screen if it regresses.
 *
 * SCOPE, stated so the boundary isn't mistaken for a gap. What a Yes answer DOES — the 400, the
 * named question, the ops route, and that no PDF is produced — is the route's behaviour and is
 * asserted against the real route in app/api/prepared-return/route.test.ts. The form does not
 * duplicate that judgement; it renders whatever the route says in its existing error panel, so
 * there is one gate and one wording.
 *
 * The control is now a segmented radio group rather than a dropdown, so an option can be
 * chosen with a plain click; `components/file-help/fields/ChoiceRow.test.tsx` covers that
 * binding. What a Yes answer DOES remains the route's business, asserted there.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import type { Mock } from "vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { PrepareReturnForm } from "@/components/file-help/PrepareReturnForm";
import { DECLARATION_STATEMENT_IDS } from "@/config/declaration";
import { SA100_TR2_QUESTIONS } from "@/config/hmrc-pdf-layout";
import { RETURN_RECORD_RETENTION_PERIOD } from "@/config/retention";
import type { PreparePane } from "@/lib/calculator/steps";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import type { FilingFigures } from "@/lib/filing/sa103s-return";

const figures: FilingFigures = {
  turnover: 42_000,
  totalAllowableExpenses: 9_000,
  cisDeducted: 8_400,
  capitalAllowances: 0,
  zeroEmissionCarAllowance: 0,
  otherBusinessIncome: 0,
};

/**
 * Stands in for Calculator.tsx, which owns the pane because it owns the URL.
 *
 * Holding real state here rather than passing a fixed `pane` is what keeps these
 * tests exercising the actual navigation: a submit asks for "choice", the host
 * grants it, and the choice screen appears — the same round trip the browser
 * makes through history. A hard-coded prop would assert the render branches while
 * proving nothing about the moves between them.
 */
function PaneHost(props: Partial<ComponentProps<typeof PrepareReturnForm>>) {
  const [pane, setPane] = useState<PreparePane | null>(null);
  return (
    <PrepareReturnForm
      figures={figures}
      taxYear="2025/26"
      region="rest_of_uk"
      businessDescription="Plumber"
      onBack={() => {}}
      pane={pane}
      onPane={setPane}
      {...props}
    />
  );
}

/** Props override so a test can supply its own listener without a second copy of the defaults. */
function renderForm(props?: Partial<ComponentProps<typeof PrepareReturnForm>>) {
  return render(<PaneHost {...props} />);
}

/**
 * The radio group for one TR2 question, found by its accessible name. The label is
 * escaped before it becomes a pattern — "Residence and foreign income (FIG)" is a valid
 * regex that matches something else entirely, so an unescaped query fails on the form's
 * real wording.
 */
const questionControl = (label: string) =>
  screen.getAllByRole("radiogroup", {
    name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
  })[0];

/**
 * The input a field's visible <label> points at. Deliberately not `getByLabelText`:
 * that also matches `aria-label`, which every one of these fields already carried while
 * it was placeholder-only — so it would have passed against the markup this replaces.
 */
function labeled(text: string) {
  const label = screen.getByText(text, { selector: "label" });
  return document.getElementById(label.getAttribute("for") ?? "");
}

/**
 * Answer one Yes/No question by clicking its segmented control. The question is matched on
 * its EXACT accessible name, not a substring: /Employment/i also matches "Self-employment",
 * so a loose query would answer the wrong question and still look green.
 */
function answer(question: string, choice: "Yes" | "No") {
  const group = screen.getByRole("radiogroup", { name: question });
  fireEvent.click(within(group).getByRole("radio", { name: choice }));
}

/**
 * Render the form, complete every required answer, and submit it — the one path that reaches
 * the server. Built on `renderForm`/`labeled` above rather than a second copy of the field
 * list, and it waits for the request so a test can assert on what came back.
 *
 * The TR2 answers are Self-employment Yes and the other eight No: any other combination is
 * refused by the route, so it is the only shape that gets a prepared return back.
 */
async function fillAndSubmit(
  props?: Partial<ComponentProps<typeof PrepareReturnForm>>,
) {
  const view = renderForm(props);
  await screen.findByText("Full name", { selector: "label" });

  for (const [label, value] of [
    ["Full name", "Dave Smith"],
    ["Unique Taxpayer Reference (UTR)", "1234567890"],
    ["National Insurance number", "AB123456C"],
    ["Address line 1", "1 Example Street"],
    ["Town or city", "Newcastle"],
    ["Postcode", "NE1 4ST"],
    ["Postcode of your business address", "NE1 4ST"],
    ["What work do you do?", "Plumber"],
  ] as const) {
    fireEvent.change(labeled(label) as HTMLInputElement, {
      target: { value },
    });
  }

  // The shared date picker stores the same ISO value as the former native input.
  fireEvent.click(labeled("Date of birth") as HTMLButtonElement);
  const calendar = document.querySelector(
    '[data-slot="calendar"]',
  ) as HTMLElement;
  const dropdowns = within(calendar).getAllByRole("combobox");
  fireEvent.change(dropdowns[0], { target: { value: "5" } });
  fireEvent.change(dropdowns[1], { target: { value: "1985" } });
  fireEvent.click(
    within(calendar).getByRole("button", { name: "Saturday, 1 June 1985" }),
  );

  // SA103S 5Q/6Q — traded the whole year, which leaves boxes 5/6 blank.
  answer("Did this business start after 5 April 2025?", "No");
  answer("Did this business cease before 6 April 2026?", "No");

  // Driven off the canonical list so a new question is answered here too rather than
  // silently failing validation with no clue why.
  for (const { key, number, label } of SA100_TR2_QUESTIONS) {
    answer(`${number}. ${label}`, key === "selfEmployment" ? "Yes" : "No");
  }

  // Found by label: if the submit button's copy ever stops containing "prepare", update
  // this query to match, or every test below fails here.
  fireEvent.submit(
    screen
      .getByRole("button", { name: /prepare/i })
      .closest("form") as HTMLFormElement,
  );

  // The submit is async — the zod resolver runs, then the request. Waiting for the fetch
  // means a missed field fails here (nothing was requested) rather than in the assertion.
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  return view;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // restoreAllMocks does NOT undo vi.stubGlobal, so a stubbed fetch would leak into the
  // next test and answer a request it never made.
  vi.unstubAllGlobals();
});

it("preflights all filing details before offering the paid return", async () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
    ok: true,
    json: async () => ({ ok: true }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  const onPreflight = vi.fn();
  await fillAndSubmit({
    ownership: { kind: "token", token: "tok_live" },
    preflightOnly: true,
    onPreflight,
  });
  await screen.findByText(/check the details on your return/i);
  expect(onPreflight).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: /these details are correct/i }),
  );
  expect(
    fetchMock.mock.calls.filter(
      ([url]) => url === "/api/prepared-return?format=preflight",
    ),
  ).toHaveLength(1);
  const preflightCall = fetchMock.mock.calls.find(
    ([url]) => url === "/api/prepared-return?format=preflight",
  );
  expect(preflightCall?.[0]).toBe("/api/prepared-return?format=preflight");
  const body = JSON.parse(String(preflightCall?.[1]?.body));
  expect(body.personal.supplementaryPages.selfEmployment).toBe(true);
  expect(body.personal.supplementaryPages.ukProperty).toBe(false);
  expect(onPreflight).toHaveBeenCalledWith(
    expect.objectContaining({
      ownership: { kind: "token", token: "tok_live" },
    }),
  );
  expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
});

it("moves focus and scrolls to the details review after preparation", async () => {
  const scrollIntoView = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    })),
  );
  Element.prototype.scrollIntoView = scrollIntoView;

  await fillAndSubmit({
    ownership: { kind: "token", token: "tok_live" },
    preflightOnly: true,
  });

  const heading = await screen.findByRole("heading", {
    name: "Check the details on your return",
  });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(scrollIntoView).toHaveBeenCalledWith({
    behavior: "smooth",
    block: "start",
  });
});

it("restores the prepared details review after a reload without another preflight", async () => {
  let savedValues: Record<string, string> | null = null;
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/filing-draft") {
      const body = JSON.parse(String(init.body));
      return {
        ok: true,
        json: async () => ({
          ok: true,
          draft:
            body.action === "load" && savedValues
              ? { values: savedValues, reviewed: true }
              : null,
        }),
      };
    }
    if (url === "/api/prepared-return?format=preflight") {
      savedValues = JSON.parse(String(init.body)).draftValues;
    }
    return { ok: true, json: async () => ({ ok: true }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  const props = {
    ownership: { kind: "session" as const, leadId: "lead-1" },
    preflightOnly: true,
  };
  const first = await fillAndSubmit(props);
  await screen.findByRole("heading", {
    name: "Check the details on your return",
  });
  first.unmount();

  const onPreflight = vi.fn();
  renderForm({ ...props, onPreflight });
  await screen.findByRole("heading", {
    name: "Check the details on your return",
  });
  expect(screen.getByText("Dave Smith")).toBeTruthy();
  expect(
    fetchMock.mock.calls.filter(
      ([url]) => url === "/api/prepared-return?format=preflight",
    ),
  ).toHaveLength(1);
  fireEvent.click(
    screen.getByRole("button", { name: /these details are correct/i }),
  );
  expect(onPreflight).toHaveBeenCalledWith(
    expect.objectContaining({
      ownership: { kind: "session", leadId: "lead-1" },
    }),
  );
});

describe("PrepareReturnForm — the nine TR2 questions", () => {
  it("asks every one of the nine, in the form's own wording", () => {
    // Driven off the canonical list rather than a hard-coded nine, so adding a
    // question to SA100_TR2_QUESTIONS without rendering it fails here instead of
    // shipping a question the subbie is never asked.
    renderForm();
    for (const { label } of SA100_TR2_QUESTIONS) {
      expect(questionControl(label)).toBeTruthy();
    }
  });

  it("pre-selects NOTHING — an unanswered question is not a No", () => {
    // The whole point of this rework. A defaulted "No" is a statement the subbie
    // never made on a return they sign, and it renders perfectly if it regresses —
    // the same discipline 5Q/6Q already follows, for the same reason.
    renderForm();
    for (const { label } of SA100_TR2_QUESTIONS) {
      const radios = questionControl(label).querySelectorAll('[role="radio"]');
      // Anchor existence first: a radiogroup with zero radios would otherwise also
      // satisfy the "none selected" assertion below, which is meaningless for the
      // invariant this test's title claims to prove.
      expect(radios.length).toBe(2);
      const chosen = Array.from(radios).filter(
        (radio) => radio.getAttribute("aria-checked") === "true",
      );
      expect(chosen).toEqual([]);
    }
  });

  it("refuses to submit while the TR2 questions are unanswered", async () => {
    // Client-side validation, so an incomplete form never becomes a request. The
    // route re-checks the same thing and is authoritative — a request that skips
    // this form is refused there.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderForm();

    fireEvent.submit(
      screen
        .getByRole("button", { name: /prepare/i })
        .closest("form") as HTMLFormElement,
    );

    // Nine TR2 questions plus SA103S 5Q/6Q, which share the wording — every
    // Yes/No question on the form must be flagged, not just the pre-existing two.
    //
    // Scoped to the per-field messages by data-slot: FormErrorSummary now carries the
    // same wording once more, as the grouped row, so an unscoped text count is one
    // higher and would drift again the next time the summary's copy changes.
    await waitFor(() => {
      const perField = screen
        .getAllByText(/please answer yes or no/i)
        .filter((el) => el.getAttribute("data-slot") === "form-message");
      expect(perField.length).toBe(SA100_TR2_QUESTIONS.length + 2);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("announces a failed submit once, not once per field", async () => {
    // The defect this replaced: every FormMessage was a live region, so a blank submit
    // fired ~19 assertive announcements at once. A screen reader either interrupts
    // itself repeatedly or drops most of them, and the subbie learns nothing actionable
    // about a form they must complete correctly for a legal filing.
    renderForm();

    fireEvent.submit(
      screen
        .getByRole("button", { name: /prepare/i })
        .closest("form") as HTMLFormElement,
    );

    const summary = await screen.findByRole("alert");
    expect(screen.getAllByRole("alert").length).toBe(1);
    // And it says how much is outstanding rather than leaving them to count: 11 Yes/No
    // questions plus the 8 empty text fields.
    expect(summary.textContent).toMatch(/\d+ answers need/);
    // The eleven identical Yes/No messages collapse to one row with a count.
    expect(summary.textContent).toContain(
      `(${SA100_TR2_QUESTIONS.length + 2})`,
    );
  });

  it("shows how many of the nine have been answered", () => {
    // Nine questions on one screen is enough that "have I done them all?" is a real
    // question. The counter answers it; it does not gate anything — validation still
    // does that.
    renderForm();
    expect(screen.getByText(/0 of 9 answered/i)).toBeTruthy();

    const first = questionControl(SA100_TR2_QUESTIONS[0].label);
    fireEvent.click(within(first).getByRole("radio", { name: "No" }));

    expect(screen.getByText(/1 of 9 answered/i)).toBeTruthy();
  });
});

describe("PrepareReturnForm — the personal details", () => {
  it("prefills the captured full name and lets the customer correct it", () => {
    renderForm({ initialFullName: "  Jane Smith  " });
    const name = labeled("Full name") as HTMLInputElement;
    expect(name.value).toBe("Jane Smith");

    fireEvent.change(name, { target: { value: "Jane A. Smith" } });
    expect(name.value).toBe("Jane A. Smith");
  });

  it("leaves the full name blank when the captured name is unavailable", () => {
    renderForm({ initialFullName: null });
    expect((labeled("Full name") as HTMLInputElement).value).toBe("");
  });

  it("groups the fields under named sections", () => {
    renderForm();
    for (const legend of [
      "Your details",
      "Your address",
      "About your business",
    ]) {
      expect(screen.getByText(legend, { selector: "legend" })).toBeTruthy();
    }
  });

  it("gives every input a visible label, not just a placeholder", () => {
    // A placeholder is not a label: it is gone as soon as they type, on a form asking
    // for a UTR and a National Insurance number in adjacent boxes.
    renderForm();
    for (const label of [
      "Full name",
      "Unique Taxpayer Reference (UTR)",
      "National Insurance number",
      "Address line 1",
      "Address line 2 (optional)",
      "Town or city",
      "Postcode",
      "Postcode of your business address",
      "What work do you do?",
    ]) {
      expect(labeled(label)?.tagName).toBe("INPUT");
    }
    expect(screen.getByRole("button", { name: "Date of birth" })).toBeTruthy();
  });

  it("uses the shared date picker for birth and trading dates", () => {
    renderForm();
    const birth = screen.getByRole("button", { name: "Date of birth" });
    expect(birth.getAttribute("data-slot")).toBe("form-control");
    expect(birth.getAttribute("aria-describedby")).toBeTruthy();

    fireEvent.click(
      within(
        questionControl("Did this business start after 5 April 2025?"),
      ).getByRole("radio", { name: "Yes" }),
    );
    fireEvent.click(
      within(
        questionControl("Did this business cease before 6 April 2026?"),
      ).getByRole("radio", { name: "Yes" }),
    );
    expect(
      screen.getByRole("button", { name: "Date your business started" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Your final date of trading" }),
    ).toBeTruthy();
    expect(document.querySelector('input[type="date"]')).toBeNull();
  });

  it("still prefills the business postcode from the home postcode, and never overwrites", () => {
    // SA103S box 2 is its own question (Aaron's request), not a silent copy — but for
    // the "I work from home" case it should be one keystroke. Prefill on focus, only
    // ever into an empty field.
    renderForm();
    fireEvent.change(labeled("Postcode") as HTMLInputElement, {
      target: { value: "NE1 4ST" },
    });
    const business = labeled(
      "Postcode of your business address",
    ) as HTMLInputElement;
    // `focusIn`, not `focus`: React 17+ delegates onFocus to the bubbling `focusin`
    // event, and fireEvent.focus dispatches a non-bubbling `focus` that React never
    // sees — the handler would silently never run and the test would fail against
    // working code.
    fireEvent.focusIn(business);
    expect(business.value).toBe("NE1 4ST");

    fireEvent.change(business, { target: { value: "SW1A 1AA" } });
    fireEvent.focusIn(business);
    expect(business.value).toBe("SW1A 1AA");
  });

  it("labels the optional repayment fields and says they are optional", () => {
    // Genuinely optional — a blank block still produces a valid, postable return — so
    // the section has to say so rather than implying it is required.
    renderForm();
    expect(
      screen.getByText("Where should HMRC send your refund?", {
        selector: "legend",
      }),
    ).toBeTruthy();
    for (const label of [
      "Name of bank or building society",
      "Name of account holder",
      "Sort code",
      "Account number",
    ]) {
      expect(labeled(label)?.tagName).toBe("INPUT");
    }
  });
});

/**
 * The Art. 13 retention notice. Aaron passed an earlier draft with one reservation — that
 * telling a subbie we keep "the records behind your claim" sounds like it covers the
 * documents they uploaded — so what these tests pin is the SEPARATION, not the presence of
 * some retention wording. The dangerous failure is a single sentence that reads as a
 * six-year promise over their bank statements, on the screen where they hand over a UTR
 * and a National Insurance number and where nothing can be corrected afterwards.
 */
describe("PrepareReturnForm — the retention notice", () => {
  /**
   * The whole notice as one string. Read from the container rather than per-paragraph,
   * because an over-promise assembled across two elements would still read as one
   * sentence to the subbie and must still fail these tests.
   */
  function noticeText(): string {
    const heading = screen.getByText(
      "Why we need this, and how long we keep it",
    );
    return heading.parentElement?.textContent ?? "";
  }

  it("says why HMRC needs these details, on the screen that collects them", () => {
    // Art. 13 wants this at the time of collection, not behind a link to /privacy.
    renderForm();
    expect(noticeText()).toContain(
      "We need your UTR, National Insurance number, date of birth and address",
    );
    expect(noticeText()).toContain("We can't prepare the return without them");
  });

  it("gives our workings the enquiry-window period, from config", () => {
    renderForm();
    const text = noticeText();
    expect(text).toContain("our workings");
    expect(text).toContain(RETURN_RECORD_RETENTION_PERIOD);
    expect(text).toContain("After that we delete them");
  });

  it("keeps their CIS statements too — the one document carve-out", () => {
    // Rich approved this outright ("Yes we can keep as cost nearly 0"), so it is the one
    // source document we DO commit to, and it has to be named rather than implied.
    renderForm();
    expect(noticeText()).toContain("CIS deduction statements");
  });

  it("tells them plainly to keep their own bank statements and receipts", () => {
    // The live risk the whole notice exists to prevent: a subbie binning a statement
    // because they assumed we held it. It must be an instruction, not a disclaimer.
    renderForm();
    const text = noticeText();
    expect(text).toContain("Keep your own bank statements and receipts");
    expect(text).toContain("not part of the record above");
    expect(text).toContain("If HMRC asks to see them, it asks you");
  });

  it("never promises to keep their bank statements, and never sells a storage tier", () => {
    // Two opposite over-promises. The first is Aaron's reservation. The second is the
    // paid storage product, which must not be dangled at the point of collection.
    renderForm();
    const text = noticeText();
    expect(text).not.toMatch(/we keep your bank statements/i);
    expect(text).not.toMatch(/store (?:them|your documents) for you/i);
    expect(text).not.toMatch(/storage plan|subscription|upgrade/i);
  });
});

/**
 * The route choice. The ordering is the invariant here: the form submits to `?format=boxes`
 * FIRST, and the choice screen exists only once the server has accepted and prepared the
 * return — so two routes can never be offered for a return the route then refuses.
 */
describe("PrepareReturnForm — the finished return", () => {
  // `satisfies` and not a bare literal: this fixture stands in for the route's real response,
  // so a rename in HandoverAction (`copyValue` → something else) must break compilation here
  // rather than leave this suite green while the live flow renders nothing.
  const HANDOVER = {
    taxYear: "2025/26",
    business: [
      {
        box: "1",
        label: "Description of business",
        action: { kind: "answer", display: "Plumber" },
      },
    ],
    figures: [
      {
        box: "9",
        label: "Your turnover",
        action: { kind: "copy", display: "£42,000", copyValue: "42000" },
      },
    ],
  } satisfies OnlineHandover;

  /** A JSON response, the shape every non-PDF branch of the route returns. */
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  /** A 200 carrying the prepared handover, as the `?format=boxes` branch returns it. */
  const preparedResponse = () => jsonResponse({ ok: true, handover: HANDOVER });

  /** The `?format=pdf` branch's success: a blob, not JSON. */
  const pdfResponse = () =>
    new Response(new Blob(["%PDF-1.7"]), {
      status: 200,
      headers: { "content-type": "application/pdf" },
    });

  it("automatically requests the paid boxes and PDF after preflight and payment", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ ok: true, draft: null }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(preparedResponse())
      .mockResolvedValueOnce(pdfResponse());
    vi.stubGlobal("fetch", fetchMock);
    const props = {
      ownership: { kind: "token" as const, token: "tok_live" },
      autoDownloadWhenReady: true,
    };
    const view = await fillAndSubmit({ ...props, preflightOnly: true });
    await screen.findByText(/check the details on your return/i);
    fireEvent.click(
      screen.getByRole("button", { name: /these details are correct/i }),
    );

    view.rerender(<PaneHost {...props} preflightOnly={false} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/filing-draft",
      "/api/filing-draft",
      "/api/prepared-return?format=preflight",
      "/api/prepared-return?format=boxes",
      "/api/prepared-return?format=pdf",
    ]);
    expect(screen.getByRole("button", { name: /download/i })).toBeTruthy();
  });

  /**
   * A fetch that always prepares successfully. `mockImplementation`, not
   * `mockResolvedValue`: a Response body can only be read once, so a shared instance would
   * make a second call fail for a reason the test never intended.
   */
  const preparedOk = () =>
    vi.fn().mockImplementation(() => Promise.resolve(preparedResponse()));

  /**
   * The exact string one fetch call POSTed, so two calls can be compared byte for byte.
   * Throws rather than returning undefined — `undefined === undefined` would let the
   * one-payload-builder assertion below pass against a request that sent no body at all.
   */
  function bodyOf(mock: Mock, call: number): string {
    const init = mock.mock.calls[call]?.[1] as RequestInit | undefined;
    if (typeof init?.body !== "string") {
      throw new Error(`fetch call ${call} sent no string body`);
    }
    return init.body;
  }

  it("asks the boxes endpoint on submit and offers both routes", async () => {
    const fetchMock = preparedOk();
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/prepared-return?format=boxes",
      expect.objectContaining({ method: "POST" }),
    );
    // BOTH routes on the one page — the download and HMRC's own link, together. Until
    // 9 Sep 2026 this asserted a "Show me my figures" button on a route-choice screen.
    expect(
      await screen.findByRole("button", { name: /download/i }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in to hmrc/i })).toBeTruthy();
    // The figures are on the same screen now, not one click further in.
    expect(screen.getByText("Box 9")).toBeTruthy();

    // What the body CARRIES, not just where it went. Both blocks below render perfectly if
    // they regress — a dropped `declaration` is a 400 the subbie can't act on, and a flipped
    // confirmation would assert on a signed return something they never confirmed.
    const sent = JSON.parse(bodyOf(fetchMock, 0));
    expect(sent.declaration.confirmations).toEqual(
      Object.fromEntries(DECLARATION_STATEMENT_IDS.map((id) => [id, true])),
    );
    // The nine TR2 answers travel as booleans keyed by question — the Yes and one No, so a
    // block that lost its per-question mapping can't pass by answering everything alike.
    expect(sent.personal.supplementaryPages.selfEmployment).toBe(true);
    expect(sent.personal.supplementaryPages.employment).toBe(false);
  });

  // ⛔ ONE PROP, ONE BODY KEY. `authorizedCase: { leadId }` came OFF this
  // component on 16 Sep 2026 when the route grew a second door: two props
  // meaning the same claim is how the two ends of a wire drift apart. The route
  // still ACCEPTS the old key (see its own test), but nothing here sends it.
  it("sends the ownership proof, and no authorizedCase beside it", async () => {
    const fetchMock = preparedOk();
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit({ ownership: { kind: "token", token: "tok_live" } });

    const sent = JSON.parse(bodyOf(fetchMock, 0));
    expect(sent.ownership).toEqual({ kind: "token", token: "tok_live" });
    // A stray legacy key would let the route's precedence decide which case is
    // prepared, rather than this component saying it once.
    expect(sent.authorizedCase).toBeUndefined();
    expect(sent.authorisedCase).toBeUndefined();
  });

  it("sends the session proof the dashboard gives it", async () => {
    const fetchMock = preparedOk();
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit({ ownership: { kind: "session", leadId: "lead-1" } });

    expect(JSON.parse(bodyOf(fetchMock, 0)).ownership).toEqual({
      kind: "session",
      leadId: "lead-1",
    });
  });

  it("sends no ownership at all when it was given none", async () => {
    // The anonymous mode. An `ownership` key appearing here would put the route
    // on a branch that reads server state for a caller who proved nothing.
    const fetchMock = preparedOk();
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit();

    expect(JSON.parse(bodyOf(fetchMock, 0)).ownership).toBeUndefined();
  });

  it("builds the PDF from the same body the boxes came from", async () => {
    // THE one-payload-builder invariant, as a byte comparison: the paper route re-POSTs, and
    // a PDF prepared from a different body than the boxes already on screen is the exact
    // failure this flow cannot have. It also pins something nothing else asserts —
    // `downloadPdf` reads `form.getValues()` while the <form> is UNMOUNTED, which only works
    // because RHF's `shouldUnregister` defaults to false. Flip that and the second body
    // silently loses every field.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(preparedResponse())
      .mockResolvedValueOnce(pdfResponse());
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit();
    fireEvent.click(await screen.findByRole("button", { name: /download/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/prepared-return?format=pdf");
    expect(bodyOf(fetchMock, 1)).toBe(bodyOf(fetchMock, 0));

    // The button comes back out of its pending state — the `finally` reset, which a thrown
    // error inside the try would otherwise leave stuck on the spinner forever. While
    // downloading its accessible name is "Loading Preparing your PDF…" (the Spinner's label
    // plus the visible text), so matching /download/ again is the assertion that it recovered.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /download/i })).toBeTruthy(),
    );
  });

  it("shows why the PDF failed and leaves the online route working", async () => {
    // The two routes fail INDEPENDENTLY: a refused PDF must not take the box list down with
    // it, and it must say what the server said rather than a generic apology.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(preparedResponse())
      .mockResolvedValueOnce(
        jsonResponse(
          { ok: false, error: "We couldn't build your PDF just now." },
          400,
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit();
    fireEvent.click(await screen.findByRole("button", { name: /download/i }));

    expect(await screen.findByText(/couldn't build your PDF/i)).toBeTruthy();
    // The online half is untouched: the figures are still listed and HMRC's link still
    // works, so a refused PDF costs the paper route only.
    expect(screen.getByText("Box 9")).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in to hmrc/i })).toBeTruthy();
  });

  it("drops a stale PDF failure when the form is submitted again", async () => {
    // Back-and-resubmit: without clearing `pdfError` in onSubmit, the previous attempt's
    // failure is still in state and reappears on the fresh choice screen, under a Download
    // button nobody has pressed this time — an error about a request that never happened.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(preparedResponse())
      .mockResolvedValueOnce(
        jsonResponse({ ok: false, error: "We couldn't build your PDF." }, 400),
      )
      .mockResolvedValueOnce(preparedResponse());
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit();
    fireEvent.click(await screen.findByRole("button", { name: /download/i }));
    expect(await screen.findByText(/couldn't build your PDF/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.submit(
      screen
        .getByRole("button", { name: /prepare/i })
        .closest("form") as HTMLFormElement,
    );

    expect(
      await screen.findByRole("button", { name: /download/i }),
    ).toBeTruthy();
    expect(screen.queryByText(/couldn't build your PDF/i)).toBeNull();
  });

  it("shows the box-by-box figures with no route to choose first", async () => {
    // Rich's page 8: everything on one page. The figures used to sit behind a
    // "Show me my figures" click on the route-choice screen; a subbie who wanted to file
    // online had to pick a route before seeing a single box.
    vi.stubGlobal("fetch", preparedOk());

    await fillAndSubmit();

    expect(await screen.findByText("Box 9")).toBeTruthy();
    expect(screen.getByText("£42,000")).toBeTruthy();
  });

  it("reports the route chosen, without any figure in the payload", async () => {
    vi.stubGlobal("fetch", preparedOk());
    const onRouteChosen = vi.fn();

    await fillAndSubmit({ onRouteChosen });
    // With the fork gone there is no route-choice click, so following HMRC's own link is
    // what reports intent to file online — see ReturnReadyView's `onSignInToHmrc`.
    fireEvent.click(
      await screen.findByRole("link", { name: /sign in to hmrc/i }),
    );

    // The callback carries the ROUTE only. The parent adds trade/town; no figure and no
    // personal detail ever reaches analytics.
    expect(onRouteChosen).toHaveBeenCalledWith("online");
  });

  it("keeps a server refusal on the form and offers no route", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: false,
            error:
              "Your turnover is £90,000 or more, so you need the full self-employment pages (SA103F) rather than the short ones we prepare. Please speak to an accountant.",
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    await fillAndSubmit();

    expect(await screen.findByText(/SA103F/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
    expect(screen.queryByText("Box 9")).toBeNull();
  });

  it("goes back to the form from the route choice, keeping what was typed", async () => {
    // The whole point of the fix: a subbie who spots a typo (e.g. in their UTR) on the
    // choice screen must be able to return to the form WITHOUT losing every field they
    // already filled in. The two screens are early returns inside the same component
    // instance, so react-hook-form's state was never torn down — going back just
    // re-renders the form branch against the same `form` object.
    vi.stubGlobal("fetch", preparedOk());

    await fillAndSubmit();
    expect(
      await screen.findByRole("button", { name: /download/i }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect((labeled("Full name") as HTMLInputElement).value).toBe("Dave Smith");
    expect(
      (labeled("Unique Taxpayer Reference (UTR)") as HTMLInputElement).value,
    ).toBe("1234567890");
    expect((labeled("Postcode") as HTMLInputElement).value).toBe("NE1 4ST");
  });

  it("treats a 200 with no handover as a failure, not a route", async () => {
    // The branch that would let a MALFORMED success reach the choice screen: `ok: true` with
    // nothing to show. Offering two routes there would promise a return we hold no figures
    // for, so `handover` must stay null and the subbie stay on the form.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(() => Promise.resolve(jsonResponse({ ok: true }))),
    );

    await fillAndSubmit();

    expect(await screen.findByText(/something went wrong/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  });

  it("keeps every typed answer when the pane returns to the form", async () => {
    // The whole point of the pane split. This form persists NOTHING — resume.ts
    // enforces a no-PII allow-list — so if the component unmounts on the way back,
    // the subbie retypes their UTR, NI number, date of birth, address and nine TR2
    // answers. Asserting the VALUES, not merely that a form is on screen, is what
    // distinguishes "came back" from "came back to a blank form".
    vi.stubGlobal("fetch", preparedOk());
    await fillAndSubmit();
    expect(
      await screen.findByRole("button", { name: /download/i }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect((labeled("Full name") as HTMLInputElement).value).toBe("Dave Smith");
    expect(
      (labeled("Unique Taxpayer Reference (UTR)") as HTMLInputElement).value,
    ).toBe("1234567890");
    expect(
      (labeled("National Insurance number") as HTMLInputElement).value,
    ).toBe("AB123456C");
  });

  it("walks ready → form in one hop, not out of the flow", async () => {
    // This walked boxes → choice → form until 9 Sep 2026. With one pane there is one hop,
    // and it is the hop that mattered: Back must land on the FORM with its values, never
    // eject the subbie to the declaration gate (clampStep never returns prepare_return).
    vi.stubGlobal("fetch", preparedOk());
    await fillAndSubmit();

    // On the finished return — the screen a subbie lingers on longest, and the one we tell
    // them to leave in order to go to HMRC.
    expect(await screen.findByText(/Your turnover/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(labeled("Full name")).toBeTruthy();
  });
});

/**
 * The region question, which MOVED here from the calculator's input step on 2026-09-03.
 *
 * It is asked on this form and not on the estimate because this form produces a return
 * the subbie signs and posts: an estimate computed on rest-of-UK bands is an estimate,
 * but a Scottish RETURN computed on them reconciles against every other box on the form
 * and is simply wrong. `PaneHost` supplies a region by default (the dashboard's
 * behaviour), so tests here pass `region={undefined}` to get the asked path.
 */
describe("PrepareReturnForm — where's your main home?", () => {
  /** Base UI's select needs the full pointer sequence in jsdom; a bare click opens nothing. */
  async function chooseRegion(label: string) {
    const trigger = screen.getByRole("combobox", { name: /main home/i });
    fireEvent.pointerDown(trigger);
    fireEvent.pointerUp(trigger);
    fireEvent.click(trigger);
    const option = await screen.findByRole("option", { name: label });
    fireEvent.pointerDown(option);
    fireEvent.pointerUp(option);
    fireEvent.click(option);
    return trigger;
  }

  it("asks when the caller supplies no region", () => {
    renderForm({ region: undefined });
    expect(screen.getByRole("combobox", { name: /main home/i })).toBeTruthy();
  });

  // The dashboard route passes one, because there the region is evidence-backed and the
  // authorised figures were computed on it — re-asking would let a customer contradict
  // what they already authorised.
  it("does not ask when the caller already knows the region", () => {
    renderForm({ region: "rest_of_uk" });
    expect(screen.queryByRole("combobox", { name: /main home/i })).toBe(null);
  });

  // Nothing pre-selected, same rule as the nine TR2 questions: a defaulted answer here
  // is a statement the subbie never made on a signed return.
  it("pre-selects nothing", () => {
    renderForm({ region: undefined });
    const trigger = screen.getByRole("combobox", { name: /main home/i });
    expect(trigger.textContent).toContain("Please choose");
    expect(trigger.textContent).not.toContain("England");
  });

  // The regression this inherited from InputStep.test.tsx: Base UI's <Select.Value>
  // prints the RAW VALUE unless it can resolve a label, which is how "rest_of_uk" once
  // shipped to a subbie. Asserted on the CLOSED trigger, the only place it shows.
  it("shows the region's label, not its raw value", async () => {
    renderForm({ region: undefined });
    const trigger = await chooseRegion("England, Wales or Northern Ireland");
    expect(trigger.textContent).toContain("England, Wales or Northern Ireland");
    expect(trigger.textContent).not.toContain("rest_of_uk");
  });

  it("refuses Scotland and blocks the submit before any PII is asked for", async () => {
    renderForm({ region: undefined });
    await chooseRegion("Scotland");

    expect(
      screen.getByText(/can't prepare a Scottish return yet/i),
    ).toBeTruthy();
    // Disabled rather than left to fail validation: the refusal has to arrive before the
    // subbie types a UTR and NI number we would then refuse to use.
    expect(
      screen.getByRole("button", { name: /prepare my return/i }),
    ).toHaveProperty("disabled", true);
  });

  // No route to a human, matching RegionGateStep: there is no accountant who will vouch
  // for the Scottish bands, so a contact link would generate a lead nobody can serve.
  it("offers no contact route on the refusal", async () => {
    renderForm({ region: undefined });
    await chooseRegion("Scotland");
    const panel = screen
      .getByText(/can't prepare a Scottish return yet/i)
      .closest("div") as HTMLElement;
    expect(panel.querySelector("a")).toBe(null);
  });
});

describe("PrepareReturnForm — the unsaved-work guard", () => {
  it("reports nothing to protect until something is typed", () => {
    const onDirtyChange = vi.fn();
    renderForm({ onDirtyChange });
    // A false alarm on an untouched form would train the subbie to dismiss the one
    // prompt that matters.
    expect(onDirtyChange).toHaveBeenCalledWith(false);
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
  });

  it("reports typed work, so the parent can cancel a Back", () => {
    const onDirtyChange = vi.fn();
    renderForm({ onDirtyChange });

    fireEvent.change(labeled("Full name") as HTMLInputElement, {
      target: { value: "Dave Smith" },
    });

    expect(onDirtyChange).toHaveBeenCalledWith(true);
  });

  it("stops reporting once it unmounts", () => {
    const onDirtyChange = vi.fn();
    const { unmount } = renderForm({ onDirtyChange });
    fireEvent.change(labeled("Full name") as HTMLInputElement, {
      target: { value: "Dave Smith" },
    });

    unmount();

    // A stale `true` would block a Back on a step that no longer holds anything.
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("warns on a reload or a closed tab, but only once dirty", () => {
    renderForm();
    // `beforeunload` covers the exits history cannot see. It does NOT fire for this
    // flow's own pushState navigation, which is why the popstate veto exists
    // separately rather than as a fallback.
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    fireEvent.change(labeled("Full name") as HTMLInputElement, {
      target: { value: "Dave Smith" },
    });

    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });
});
