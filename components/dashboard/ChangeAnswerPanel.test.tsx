// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditableAnswer } from "@/lib/live-questions/editable-answers";
import { ChangeAnswerPanel } from "./ChangeAnswerPanel";

/**
 * The correction path on the authorisation screen — the half item 16 left open.
 *
 * There is no router in jsdom, so this spy is how the re-derivation is observed at
 * all. Same shape as QuestionRunner.test.tsx's.
 */
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(() => {
  cleanup();
  refresh.mockClear();
  vi.unstubAllGlobals();
});

const materialsEntry: EditableAnswer = {
  question: { id: "cis_materials_declared", kind: "cis_materials_declared" },
  answer: {
    questionId: "cis_materials_declared",
    kind: "cis_materials_declared",
    materialsPence: 2500,
  },
};

const turnoverEntry: EditableAnswer = {
  question: { id: "turnover_declared", kind: "turnover_declared" },
  answer: {
    questionId: "turnover_declared",
    kind: "turnover_declared",
    turnoverPence: 3_850_000,
    cisDeductedPence: 770_000,
  },
};

const ok = () =>
  vi.fn(
    async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
  );

function renderPanel(editable: readonly EditableAnswer[]) {
  return render(
    <ChangeAnswerPanel
      ownership={{ kind: "session", leadId: "lead-1" }}
      editable={editable}
    />,
  );
}

describe("ChangeAnswerPanel", () => {
  it("renders nothing when there is nothing a customer may change", () => {
    // The honest state for a case whose only answers are the two that HMRC and the
    // vehicle table fix in place — an empty card inviting a change would be worse
    // than no card.
    const { container } = renderPanel([]);
    expect(container.firstChild).toBeNull();
  });

  it("lists what was said, in the customer's own figures", () => {
    renderPanel([turnoverEntry, materialsEntry]);

    expect(
      screen.getByText("What you were paid, and CIS deducted"),
    ).toBeTruthy();
    // Straight from `describeAnswer`, the same formatter the in-flow Back panel
    // uses, so the two surfaces cannot describe one answer differently.
    expect(
      screen.getByText("Paid £38,500.00, CIS deducted £7,700.00"),
    ).toBeTruthy();
    expect(
      screen.getByText("Materials on your CIS statements: £25.00"),
    ).toBeTruthy();
  });

  it("names each Change button after the answer it changes", () => {
    // A column of identical "Change" buttons is unusable to a screen-reader user
    // listing them.
    renderPanel([turnoverEntry, materialsEntry]);

    expect(
      screen.getByRole("button", {
        name: "Change: Materials on your CIS statements",
      }),
    ).toBeTruthy();
  });

  it("opens the real question, with what was said above it", () => {
    renderPanel([materialsEntry]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Change: Materials on your CIS statements",
      }),
    );

    expect(screen.getByText(/already answered this one/i)).toBeTruthy();
    expect(
      screen.getByText("Materials on your CIS statements: £25.00"),
    ).toBeTruthy();
    // The question component itself, not a stand-in.
    expect(
      screen.getByRole("textbox", {
        name: "Materials shown on your CIS statements",
      }),
    ).toBeTruthy();
  });

  it("saves the new answer against the same question, then re-derives", async () => {
    const fetchMock = ok();
    vi.stubGlobal("fetch", fetchMock);
    renderPanel([materialsEntry]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Change: Materials on your CIS statements",
      }),
    );
    fireEvent.change(
      screen.getByRole("textbox", {
        name: "Materials shown on your CIS statements",
      }),
      {
        target: { value: "60" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));

    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/dashboard/answers",
      expect.objectContaining({
        method: "POST",
        // The SAME questionId — which is what makes this an edit rather than a
        // second answer: live_question_answers is read latest-per-question.
        body: JSON.stringify({
          ownership: { kind: "session", leadId: "lead-1" },
          answer: {
            questionId: "cis_materials_declared",
            kind: "cis_materials_declared",
            materialsPence: 6000,
          },
        }),
      }),
    );
    // Closed, so the refreshed list is what shows next rather than a question
    // that has just been answered.
    await vi.waitFor(() =>
      expect(screen.queryByText(/already answered this one/i)).toBeNull(),
    );
  });

  it("changes nothing when the customer backs out", () => {
    const fetchMock = ok();
    vi.stubGlobal("fetch", fetchMock);
    renderPanel([materialsEntry]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Change: Materials on your CIS statements",
      }),
    );
    fireEvent.click(screen.getByText(/leave it as it is/i));

    expect(screen.queryByText(/already answered this one/i)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps the question open and says so when the save fails", async () => {
    // Closing on a failure would drop the customer back to a list still showing
    // the OLD figure, with nothing to say their correction never landed.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "save_failed" }), {
            status: 500,
          }),
      ),
    );
    renderPanel([materialsEntry]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Change: Materials on your CIS statements",
      }),
    );
    fireEvent.change(
      screen.getByRole("textbox", {
        name: "Materials shown on your CIS statements",
      }),
      {
        target: { value: "60" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(
      screen.getByText(/nothing you've already answered has been lost/i),
    ).toBeTruthy();
    expect(
      screen.getByRole("textbox", {
        name: "Materials shown on your CIS statements",
      }),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("never tells a customer to retry a choice HMRC has fixed", async () => {
    // `replaceability` keeps motor_method out of the list, so this 409 should be
    // unreachable — but "try again" is the one message that can never come true,
    // so the wording is asserted rather than left to the generic branch.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "method_locked" }), {
            status: 409,
          }),
      ),
    );
    renderPanel([materialsEntry]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Change: Materials on your CIS statements",
      }),
    );
    fireEvent.change(
      screen.getByRole("textbox", {
        name: "Materials shown on your CIS statements",
      }),
      {
        target: { value: "60" },
      },
    );
    fireEvent.click(screen.getByText("Continue"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/HMRC/);
    expect(alert.textContent).not.toMatch(/try again/i);
  });
});

import { RevisionProvider } from "@/components/return-revisions/RevisionContext";

it("includes the draft selector when changing a paid answer", async () => {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ ok: true }), { status: 201 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    <RevisionProvider revisionId="draft-a" editable>
      <ChangeAnswerPanel
        ownership={{ kind: "session", leadId: "lead-1" }}
        editable={[materialsEntry]}
      />
    </RevisionProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Change: Materials on your CIS statements",
    }),
  );
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Materials shown on your CIS statements",
    }),
    { target: { value: "60" } },
  );
  fireEvent.click(screen.getByText("Continue"));
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
    revisionId: "draft-a",
  });
});
