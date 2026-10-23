// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionsFormNavigation } from "@/components/dashboard/QuestionsFormNavigation";
import { CisTaxReview } from "./CisTaxReview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers.
afterEach(cleanup);

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const draft = (over: Record<string, unknown> = {}) => ({
  ok: true,
  draft: {
    status: "ready",
    grossPence: 500_000,
    deductedPence: 100_000,
    materialsPence: 20_000,
    reconciledFiles: 2,
    failedFiles: 0,
    outOfYearFiles: 0,
    confirmed: false,
    claimMaterials: false,
    ...over,
  },
});

/** The draft load, then a successful confirmation. */
const answerDraftThenSave = (body: unknown) => {
  fetchMock
    .mockResolvedValueOnce({ ok: true, json: async () => body } as Response)
    .mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
};

/**
 * Whether the control refuses input.
 *
 * ⚠️ BOTH ATTRIBUTES, because Base UI's Checkbox renders a
 * `<button role="checkbox">` and may express the state through either the
 * native attribute or `aria-disabled`. Asserting one alone would pass against
 * a control that only LOOKS locked.
 */
const locked = (el: HTMLElement) =>
  el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";

const tick = () =>
  screen.getByRole("checkbox", { name: /i personally paid these materials/i });

describe("CisTaxReview — the materials declaration", () => {
  it("explains a checked voucher outside the case year without calling it unreadable", async () => {
    answerDraftThenSave(
      draft({ reconciledFiles: 0, outOfYearFiles: 1, grossPence: 0 }),
    );
    render(<CisTaxReview token="tok" />);
    expect(
      await screen.findByText(
        /No checked CIS statements belong to this tax year/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/could not read figures/i)).toBeNull();
  });
  it("keeps a failed confirmation retry available after restoring the saved figures", async () => {
    answerDraftThenSave(draft({ confirmed: true }));
    render(<CisTaxReview token="tok" />);
    const gross = await screen.findByLabelText("Gross income");
    fireEvent.change(gross, { target: { value: "6000" } });
    fetchMock.mockResolvedValueOnce({ ok: false });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm CIS figures" }),
      ),
    );
    expect(screen.getByRole("alert").textContent).toContain("Please try again");
    fireEvent.change(gross, { target: { value: "5000" } });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm CIS figures" }),
      ),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("blocks invalid edits to confirmed figures and allows a corrected reconfirmation", async () => {
    answerDraftThenSave(draft({ confirmed: true, claimMaterials: true }));
    const blocked = vi.fn();
    render(
      <QuestionsFormNavigation formHref="/upload/tok/return">
        <a
          href="/upload/tok/return"
          onClick={(event) => {
            blocked(event.defaultPrevented);
            event.preventDefault();
          }}
        >
          Form
        </a>
        <CisTaxReview token="tok" />
      </QuestionsFormNavigation>,
    );
    const gross = await screen.findByLabelText("Gross income");
    fireEvent.change(gross, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("link", { name: "Form" }));
    expect(blocked).toHaveBeenLastCalledWith(true);
    expect(gross.getAttribute("aria-invalid")).toBe("true");
    expect(locked(tick())).toBe(true);
    fireEvent.change(gross, { target: { value: "6000" } });
    fireEvent.click(screen.getByRole("link", { name: "Form" }));
    expect(blocked).toHaveBeenLastCalledWith(true);
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm CIS figures" }),
      ),
    );
    fireEvent.click(screen.getByRole("link", { name: "Form" }));
    expect(blocked).toHaveBeenLastCalledWith(false);
    expect(locked(tick())).toBe(true);
  });
  it("refreshes a waiting CIS draft until the checked figures are ready", async () => {
    vi.useFakeTimers();
    try {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: async () => draft({ status: "waiting" }),
        })
        .mockResolvedValueOnce({ ok: true, json: async () => draft() });
      render(<CisTaxReview token="tok" />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        screen.queryByRole("region", { name: "Review CIS tax figures" }),
      ).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(
        screen.getByRole("region", { name: "Review CIS tax figures" }),
      ).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the customer supply figures when every CIS file was unreadable", async () => {
    answerDraftThenSave(
      draft({
        reconciledFiles: 0,
        failedFiles: 2,
        grossPence: 0,
        deductedPence: 0,
        materialsPence: 0,
      }),
    );
    render(<CisTaxReview token="tok" />);
    expect(
      await screen.findByText(/Enter the totals from them below/),
    ).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm CIS figures" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Gross income"), {
      target: { value: "5,000.00" },
    });
    expect(confirm.hasAttribute("disabled")).toBe(false);
  });

  it("shows pounds and pence but saves exact integer pence for every CIS figure", async () => {
    answerDraftThenSave(
      draft({
        grossPence: 4_200_000,
        deductedPence: 840_000,
        materialsPence: 12_345,
      }),
    );
    render(<CisTaxReview token="tok" />);

    const gross = (await screen.findByLabelText(
      "Gross income",
    )) as HTMLInputElement;
    const deducted = screen.getByLabelText("CIS deducted") as HTMLInputElement;
    const materials = screen.getByLabelText(
      "CIS Cost of Materials",
    ) as HTMLInputElement;
    expect(gross.value).toBe("42,000.00");
    expect(deducted.value).toBe("8,400.00");
    expect(materials.value).toBe("123.45");

    fireEvent.change(gross, { target: { value: "42,000.07" } });
    fireEvent.change(deducted, { target: { value: "8,400.12" } });
    fireEvent.change(materials, { target: { value: "123.49" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm CIS figures" }),
    );

    const save = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(JSON.parse(String(save[1].body))).toMatchObject({
      grossPence: 4_200_007,
      deductedPence: 840_012,
      materialsPence: 12_349,
    });
  });

  it("does not round malformed or sub-penny input", async () => {
    answerDraftThenSave(draft());
    render(<CisTaxReview token="tok" />);
    const gross = (await screen.findByLabelText(
      "Gross income",
    )) as HTMLInputElement;
    const confirm = screen.getByRole("button", { name: "Confirm CIS figures" });
    fireEvent.change(gross, { target: { value: "5,000.001" } });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.change(gross, { target: { value: "-5,000.00" } });
    expect(confirm.hasAttribute("disabled")).toBe(true);
  });
  it("starts unticked and unlocked, so nothing is claimed by default", async () => {
    answerDraftThenSave(draft());

    render(<CisTaxReview token="tok" />);

    const box = await screen.findByRole("checkbox", {
      name: /i personally paid these materials/i,
    });
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(locked(box)).toBe(false);
    expect(
      screen.getByText(/not automatically included as an expense/i).textContent,
    ).toContain("tick the box and select Confirm CIS figures");
  });

  it("warns that the tick is final BEFORE it is, not after", async () => {
    // ⛔ THE WHOLE REASON THIS TEST EXISTS. A control that cannot be undone
    // has to say so while it can still be undone. Telling somebody after the
    // fact is the `cis_skipped_at` trap: one press, no way back, no warning.
    answerDraftThenSave(draft());
    render(<CisTaxReview token="tok" />);

    // Nothing to warn about while it is unticked.
    const box = await screen.findByRole("checkbox", {
      name: /i personally paid these materials/i,
    });
    expect(screen.queryByText(/this tick is final/i)).toBeNull();

    fireEvent.click(box);

    expect(screen.getByText(/this tick is final/i)).toBeTruthy();
    expect(screen.getByText(/tick the box and select/i)).toBeTruthy();
    // And it is still undoable at this point, which is what makes the warning
    // useful rather than an apology.
    expect(locked(tick())).toBe(false);
  });

  it("locks the tick once the confirmation has been saved", async () => {
    answerDraftThenSave(draft());
    render(<CisTaxReview token="tok" />);

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /i personally paid these materials/i,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /confirm cis figures/i }),
    );

    // Awaiting the control's own re-render after the save resolves.
    expect(
      await screen.findByText(/This choice cannot be undone/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/You confirmed that you paid for these materials/i)
        .textContent,
    ).toContain("want to claim them as an expense");
    expect(screen.queryByText(/tick the box and select/i)).toBeNull();
    expect(locked(tick())).toBe(true);
  });

  it("stays locked across a reload, from the SERVER's record and not this session's", async () => {
    // ⛔ THE LOCK MUST SURVIVE THE PAGE. Seeded only from local state it would
    // last until the subbie came back, and they would find the claim they
    // made silently unticked, which reads as us having dropped it.
    answerDraftThenSave(draft({ confirmed: true, claimMaterials: true }));

    render(<CisTaxReview token="tok" />);

    const box = await screen.findByRole("checkbox", {
      name: /i personally paid these materials/i,
    });
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(locked(box)).toBe(true);
  });

  it("does NOT lock a confirmation that claimed nothing", async () => {
    // Confirming the figures without claiming materials leaves the
    // declaration open: they have said nothing about materials yet, so there
    // is nothing to hold them to.
    answerDraftThenSave(draft({ confirmed: true, claimMaterials: false }));

    const box = await (async () => {
      render(<CisTaxReview token="tok" />);
      return screen.findByRole("checkbox", {
        name: /i personally paid these materials/i,
      });
    })();

    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(locked(box)).toBe(false);
  });

  it("sends the claim with the confirmation", async () => {
    answerDraftThenSave(draft());
    render(<CisTaxReview token="tok" />);

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: /i personally paid these materials/i,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /confirm cis figures/i }),
    );

    const save = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(JSON.parse(String(save[1].body))).toMatchObject({
      claimMaterials: true,
      materialsPence: 20_000,
    });
  });
});
