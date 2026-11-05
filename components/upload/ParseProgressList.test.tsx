// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";

// These upload integration cases exercise the walkthrough after restoration.
vi.mock("@/config/journey-video", () => ({
  CUSTOMER_JOURNEY_VIDEO_ENABLED: true,
}));

import {
  JourneyVideoProvider,
  JourneyVideoTrigger,
} from "@/components/journey/JourneyVideo";
import { pdf, pick } from "../../test/stubs/file-picker";
import { ParseProgressList } from "./ParseProgressList";

const navigation = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into `screen`.
afterEach(cleanup);

const fetchMock = vi.fn();

beforeEach(() => {
  navigation.refresh.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const progress = (over: Record<string, unknown> = {}) => ({
  ok: true,
  progress: {
    files: [{ name: "march.pdf", state: "waiting" }],
    read: 0,
    total: 1,
    spendLines: 0,
    merchants: 0,
    categorised: "pending",
    ...(over.categorised === "done" ? { reviewComplete: true } : {}),
    restarted: false,
    ...over,
  },
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => body } as Response);

describe("ParseProgressList", () => {
  it("says what the AI does and whose check it is", async () => {
    answer(progress());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/our ai reads every statement/i)).toBeTruthy(),
    );
    expect(
      screen.getByText(/nothing goes on your return until you say so/i),
    ).toBeTruthy();
  });

  it("renders the review destination as reading and sorting bands", async () => {
    answer(
      progress({
        files: [
          {
            name: "current-account.pdf",
            state: "read",
            reason: null,
            family: "bank",
            paymentCount: 12,
            periodStart: "2025-04-06",
            periodEnd: "2025-05-05",
            reconciliationKind: "bank_balance",
          },
          {
            name: "visa.pdf",
            state: "read",
            reason: null,
            family: "credit_card",
            paymentCount: 4,
            periodStart: "2025-04-01",
            periodEnd: "2025-04-30",
            reconciliationKind: "card_balance",
          },
        ],
        read: 2,
        total: 2,
        spendLines: 16,
        merchants: 3,
        sorting: [
          { key: "materials", label: "Materials", payments: 11 },
          { key: "needs_help", label: "Need your help", payments: 5 },
        ],
        categorised: "done",
      }),
    );

    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
        nextHref="/upload/tok/questions"
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Documents processed")).toBeTruthy(),
    );
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Documents processed",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your statements have been read and checked, and your payments categorized.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Payments categorized.")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Sorting" })).toBeNull();
    expect(
      screen.getByText(/12 payments · Apr 2025 to May 2025/i),
    ).toBeTruthy();
    // ⛔ THE MIDDLE BAND IS GONE (22 Sep 2026, Gabriel): "Checking it adds up"
    // explained our own arithmetic to someone who had not asked, between the
    // two cards they had. Asserted absent rather than simply unasserted, so
    // re-adding it is a failing test rather than a silent return.
    expect(
      screen.queryByRole("heading", { name: "Checking it adds up" }),
    ).toBeNull();
    expect(screen.queryByText(/opening balance \+ money in/i)).toBeNull();
    expect(screen.queryByText(/previous balance \+ purchases/i)).toBeNull();
    const sortingRows = within(
      screen.getByRole("list", { name: "Sorting totals" }),
    ).getAllByRole("listitem");
    expect(sortingRows).toHaveLength(2);
    // Keep each category associated with its count when the list uses separate columns.
    expect(within(sortingRows[0]).getByText("Materials")).toBeTruthy();
    expect(within(sortingRows[0]).getByText("11")).toBeTruthy();
    expect(within(sortingRows[1]).getByText("Need your help")).toBeTruthy();
    expect(within(sortingRows[1]).getByText("5")).toBeTruthy();
    expect(
      screen.getByText(
        // No statement count in this sentence any more: `read` now includes CIS
        // statements, which contribute no spend lines, so "across N statements"
        // would attribute bank payments to documents that produced none.
        "We read 16 payments. 3 things need a decision from you.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Continue to Questions" })
        .getAttribute("href"),
    ).toBe("/upload/tok/questions");
  });

  it("lets the customer hold a failed file from the review destination", async () => {
    const failed = progress({
      files: [
        {
          name: "may.pdf",
          state: "unreadable",
          reason: "does_not_add_up",
          family: "bank",
          holdRef: "opaque-file-ref",
        },
      ],
    });
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => failed } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true }),
      } as Response)
      .mockResolvedValue({ ok: true, json: async () => failed } as Response);

    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
      />,
    );
    const button = await screen.findByRole("button", {
      name: "Carry on without it",
    });
    fireEvent.click(button);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("/api/upload/statement-files/hold");
    expect(JSON.parse(String(init.body))).toEqual({
      token: "tok",
      fileRef: "opaque-file-ref",
    });
  });

  it("renders one row per file, with its own state", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
          { name: "may.pdf", state: "unreadable" },
          { name: "june.pdf", state: "missing" },
        ],
        read: 1,
        total: 4,
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(screen.getByText("april.pdf")).toBeTruthy();
    expect(screen.getAllByText(/read and checked/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/waiting to be read/i)).toBeTruthy();
    // The unreadable row's own line is the action, not a diagnosis (see the
    // "the failure reason" tests below for that).
    expect(screen.getByText(/we’ll try the new copy/i)).toBeTruthy();
    expect(screen.getByText(/didn’t reach us/i)).toBeTruthy();
  });

  it("shows fiscal-month coverage from read statement dates", async () => {
    answer(
      progress({
        files: [
          {
            name: "spring.pdf",
            state: "read",
            family: "bank",
            fileRef: "opaque-file-ref",
            periodStart: "2025-04-06",
            periodEnd: "2025-07-05",
          },
        ],
        read: 1,
      }),
    );

    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        taxYear="2025/26"
      />,
    );

    expect(
      await screen.findByRole("region", {
        name: "Statement coverage for 2025/26",
      }),
    ).toBeTruthy();
    const april = screen.getByRole("button", {
      name: "April bank statements: covered. Show details.",
    });
    expect(april).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "July bank statements: missing. Show details.",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Credit card statements" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "CIS statements" }),
    ).toBeNull();
    await userEvent.click(april);
    expect((await screen.findAllByText("spring.pdf")).length).toBe(2);
    expect(
      screen
        .getByRole("button", { name: "Open spring.pdf in a new tab" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(
      screen.getByText("Statement period: 6 Apr 2025 to 5 Jul 2025"),
    ).toBeTruthy();

    const openedWindow = {
      opener: window,
      location: { href: "about:blank" },
      close: vi.fn(),
    };
    const openSpy = vi
      .spyOn(window, "open")
      .mockReturnValue(openedWindow as unknown as Window);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ url: "https://signed.example/spring.pdf" }),
    } as Response);
    await userEvent.click(
      screen.getByRole("button", { name: "Open spring.pdf in a new tab" }),
    );
    await waitFor(() =>
      expect(openedWindow.location.href).toBe(
        "https://signed.example/spring.pdf",
      ),
    );
    expect(openedWindow.opener).toBeNull();
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe("/api/dashboard/documents/file-url");
    expect(JSON.parse(String(init.body))).toEqual({
      ownership: { kind: "token", token: "tok" },
      kind: "statement",
      fileRef: "opaque-file-ref",
    });
    openSpy.mockRestore();
  });

  it("shows the bank and card rows with missing months before a statement is read", async () => {
    answer(progress());

    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        taxYear="2025/26"
        presentation="destination"
      />,
    );

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(
      await screen.findByRole("region", {
        name: "Statement coverage for 2025/26",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "April bank statements: missing. Show details.",
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "CIS statements" }),
    ).toBeNull();
  });

  it("offers a re-upload for a terminal file, never a retry", async () => {
    answer(progress({ files: [{ name: "may.pdf", state: "unreadable" }] }));

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/send it again below/i)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  describe("the failure reason", () => {
    it("renders the mapped sentence for an unreadable row", async () => {
      answer(
        progress({
          files: [
            {
              name: "may.pdf",
              state: "unreadable",
              reason: "figures_missing",
            },
          ],
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/we could not check it adds up/i)).toBeTruthy(),
      );
      // The state line's own "send it again" call to action still renders
      // alongside it, never replaced by the reason.
      expect(screen.getByText(/send it again below/i)).toBeTruthy();
    });

    it("renders no reason for a read row", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read", reason: null }],
          read: 1,
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getAllByText(/read and checked/i).length).toBeGreaterThan(
          0,
        ),
      );
      expect(screen.queryByText(/we could not/i)).toBeNull();
      expect(screen.queryByText(/too blurry/i)).toBeNull();
    });

    it("never claims a figures_missing row could not be read — it WAS read fine", async () => {
      // ⛔ THE CRITICAL REGRESSION. `missing_balances` — every one of a
      // customer's card statements can hit this — means the document was
      // transcribed perfectly and simply lacks the balance the check needs.
      // The row must never contradict that by also saying it couldn't be
      // read, or a subbie re-scans an already-fine document instead of
      // sending the summary page that would actually fix it.
      answer(
        progress({
          files: [
            {
              name: "visa.pdf",
              state: "unreadable",
              reason: "figures_missing",
            },
          ],
        }),
      );

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText(/could not check it adds up/i)).toBeTruthy(),
      );
      const text = container.textContent ?? "";
      expect(text).not.toMatch(/could not read/i);
      expect(text).not.toMatch(/couldn.t read/i);
    });
  });

  it("reports the counts once there are some", async () => {
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        spendLines: 214,
        merchants: 19,
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/1 of 1 statements read/i)).toBeTruthy(),
    );
    expect(screen.getByText(/214 payments found/i)).toBeTruthy();
    expect(screen.getByText(/19 places you buy from/i)).toBeTruthy();
  });

  it("hides the merchant line while there is nothing to group", async () => {
    answer(progress());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/payments found/i)).toBeNull();
  });

  describe("a partial batch", () => {
    // FIX 1: a batch where one document family is usable and another is
    // blocked — the counts below are real, but built from fewer files than the
    // batch holds, and that must never be readable as covering all of them.
    it("discloses which family was blocked ALONGSIDE the partial counts", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 17,
          total: 18,
          spendLines: 214,
          merchants: 19,
          blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(
          screen.getAllByText(/17 of 18 statements read/i).length,
        ).toBeGreaterThan(0),
      );
      // The claim the counts alone would otherwise make.
      expect(screen.getByText(/214 payments found/i)).toBeTruthy();
      // The disclosure that stops it being read as covering all 18.
      expect(
        screen.getByText(/some of your documents could not be used/i),
      ).toBeTruthy();
      expect(screen.getByText(/credit card statements/i)).toBeTruthy();
    });

    it("renders nothing extra when nothing was blocked", async () => {
      answer(
        progress({
          read: 1,
          total: 1,
          spendLines: 3,
          merchants: 2,
          blockedFamilies: [],
        }),
      );

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText(/3 payments found/i)).toBeTruthy(),
      );
      expect(container.textContent ?? "").not.toMatch(/could not be used/i);
    });

    it("names the family but states no figure, amount or shortfall", async () => {
      answer(
        progress({
          read: 17,
          total: 18,
          spendLines: 214,
          merchants: 19,
          blockedFamilies: [{ source: "bank", reason: "broken" }],
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(
          screen.getByText(/some of your documents could not be used/i),
        ).toBeTruthy(),
      );
      // The disclosure card's own text must carry no digit and no currency sign —
      // the counts sit elsewhere on the same screen, not inside this notice.
      const notice = screen
        .getByText(/some of your documents could not be used/i)
        .closest('[data-slot="card"]');
      expect(notice?.textContent ?? "").not.toMatch(/£|\$|\d/);
    });

    it("tolerates an older response with no blockedFamilies field at all", async () => {
      // A tab left open across a deploy keeps polling the OLD route shape until
      // it next reloads — this must degrade to "nothing blocked", not throw.
      answer(progress({ read: 1, total: 1, spendLines: 3, merchants: 2 }));

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText(/3 payments found/i)).toBeTruthy(),
      );
      expect(container.textContent ?? "").not.toMatch(/could not be used/i);
    });
  });

  it("says it picked the batch back up only when it did", async () => {
    answer(progress({ restarted: true }));

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/picked it back up/i)).toBeTruthy(),
    );
  });

  it("makes no claim about a restart when none happened", async () => {
    answer(progress({ restarted: false }));

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/picked it back up/i)).toBeNull();
  });

  it.each([0, 32, 36])(
    "shows rounded parsing progress for %i of 36 documents above coverage",
    async (read) => {
      answer(
        progress({
          files: Array.from({ length: 36 }, (_, index) => ({
            name: `statement-${index}.pdf`,
            family: "bank",
            state: index < read ? "read" : "waiting",
          })),
          read,
          total: 36,
        }),
      );

      render(
        <ParseProgressList
          familiesDefaultOpen={true}
          token="tok"
          presentation="destination"
          taxYear="2025/26"
        />,
      );

      const bar = await screen.findByRole("progressbar", {
        name: "Document parsing progress",
      });
      const percentage = Math.round((read / 36) * 100);
      expect(bar.getAttribute("aria-valuenow")).toBe(String(percentage));
      expect(screen.getByText(`${percentage}%`)).toBeTruthy();
      expect(bar.getAttribute("aria-valuetext")).toBe(
        `${read} of 36 documents parsed (${percentage}%)`,
      );
      const statusCard = screen
        .getByRole("heading", {
          name:
            read === 36
              ? "Document reading complete"
              : "Our AI is parsing your documents",
        })
        .closest('[role="status"]');
      const statusRow = statusCard?.closest('[data-slot="item"]');
      expect(
        statusRow?.querySelector('[data-slot="item-media"] svg'),
      ).toBeTruthy();
      const coverage = screen.getByRole("region", {
        name: "Statement coverage for 2025/26",
      });
      const reviewCard = bar.closest('[data-slot="ai-review-progress"]');
      expect(
        within(bar).getByText(`${read} of 36 documents parsed`),
      ).toBeTruthy();
      if (read !== 36) {
        const checkAgain = within(reviewCard as HTMLElement).getByRole(
          "button",
          { name: "Check again" },
        );
        expect(checkAgain.closest('[data-slot="item-actions"]')).toBeTruthy();
        expect(
          checkAgain.compareDocumentPosition(bar) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
      expect(reviewCard?.nextElementSibling).toBe(coverage);
      expect(reviewCard?.parentElement?.firstElementChild).toBe(reviewCard);
    },
  );

  it.each([
    ["pending", "waiting"],
    ["running", "read"],
    ["queued", "read"],
    ["paused", "read"],
    ["blocked", "read"],
    ["done", "read"],
    ["pending", "unreadable"],
  ])(
    "keeps the orbital animation hidden for %s with a %s file",
    async (categorised, state) => {
      answer(
        progress({
          files: [{ name: "example.pdf", family: "bank", state }],
          read: state === "read" ? 1 : 0,
          categorised,
        }),
      );
      const { container } = render(
        <ParseProgressList token="tok" presentation="documents" />,
      );
      await screen.findByRole("progressbar", {
        name: "Document parsing progress",
      });
      expect(
        container.querySelector('[data-slot="orbital-loader"]'),
      ).toBeNull();
    },
  );

  it.each(["running", "queued", "paused"])(
    "keeps parsing distinct from the %s categorization stage",
    async (categorised) => {
      answer(
        progress({
          files: [{ name: "example.pdf", family: "bank", state: "read" }],
          read: 1,
          categorised,
        }),
      );
      const { container } = render(
        <ParseProgressList
          token="tok"
          presentation="documents"
          nextHref="/upload/tok/questions"
        />,
      );
      await screen.findByRole("heading", {
        name:
          categorised === "running"
            ? "Categorizing your payments"
            : categorised === "queued"
              ? "Preparing to categorize payments"
              : "Payment sorting is paused",
      });
      const bar = screen.getByRole("progressbar", {
        name: "Document parsing progress",
      });
      expect(bar.getAttribute("aria-valuenow")).toBe("100");
      expect(within(bar).getByText("1 of 1 documents parsed")).toBeTruthy();
      expect(
        container.querySelector(
          '[data-slot="item-media"] [data-slot="spinner"]',
        ) !== null,
      ).toBe(categorised !== "paused");
      const next = screen.getByRole("button", {
        name: "Continue to Questions",
      });
      expect(next.getAttribute("aria-disabled")).toBe("true");
      expect(next.closest('[data-slot="processing-actions"]')).toBeTruthy();
      expect(container.querySelector("canvas")).toBeNull();
    },
  );

  it("does not claim every document was processed when categorization finishes with an unreadable file", async () => {
    answer(
      progress({
        files: [{ name: "example.pdf", family: "bank", state: "unreadable" }],
        read: 0,
        categorised: "done",
      }),
    );
    render(<ParseProgressList token="tok" presentation="documents" />);
    await screen.findByRole("status", {
      name: "Some documents need attention",
    });
    expect(
      screen.queryByRole("heading", { name: "Documents processed" }),
    ).toBeNull();
    expect(
      screen.queryByText(
        "Your statements have been read and checked, and your payments categorized.",
      ),
    ).toBeNull();
    expect(screen.queryByText("Payments categorized.")).toBeNull();
  });

  it.each([
    ["blocked", "Some documents need attention"],
    ["unchained", "Statements do not join up"],
    ["unknown", "Document status unavailable"],
  ])(
    "uses a destructive issue alert for %s without a completion heading",
    async (categorised, title) => {
      answer(
        progress({
          files: [{ name: "example.pdf", family: "bank", state: "read" }],
          read: 1,
          categorised,
        }),
      );
      render(
        <ParseProgressList
          token="tok"
          presentation="documents"
          nextHref="/upload/tok/questions"
        />,
      );
      const issue = await screen.findByRole("status", { name: title });
      expect(issue.classList.contains("text-destructive")).toBe(true);
      expect(within(issue).getByText(title)).toBeTruthy();
      expect(
        screen.queryByRole("heading", { name: "Document reading complete" }),
      ).toBeNull();
      expect(
        screen.getByRole("progressbar", { name: "Document parsing progress" }),
      ).toBeTruthy();
      fireEvent.click(
        screen.getByRole("button", { name: "Continue to Questions" }),
      );
      expect(
        screen
          .getByRole("status", {
            name: "Requirements to continue to Questions",
          })
          .classList.contains("text-destructive"),
      ).toBe(true);
    },
  );

  it.each([null, { files: [], receivedAt: null }])(
    "hides the Documents AI review card before any uploads (CIS: %j)",
    async (cis) => {
      answer(progress({ files: [], total: 0, cis }));
      render(
        <ParseProgressList
          familiesDefaultOpen={true}
          token="tok"
          presentation="documents"
          showAddMore
          initiallyEmpty
        />,
      );
      expect(document.getElementById("ai-review")).toBeNull();
      await screen.findByRole("heading", { name: "Your documents" });
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(document.getElementById("ai-review")).toBeNull();
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Add a bank account" }),
      ).toBeNull();
    },
  );

  it("shows the Documents upload manager directly above coverage", async () => {
    answer(progress({ read: 32, total: 36 }));

    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="documents"
        taxYear="2025/26"
      />,
    );

    await screen.findByText("Our AI is parsing your documents");
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Statement coverage for 2025/26" }),
    ).toBeTruthy();
    const card = document.getElementById("ai-review");
    expect(card?.getAttribute("data-slot")).toBe("ai-review-progress");
    expect(card?.parentElement?.firstElementChild).toBe(card);
    const documents = screen
      .getByRole("heading", { name: "Your documents" })
      .closest('[data-slot="parse-destination"]');
    expect(documents?.nextElementSibling).toBe(
      screen.getByRole("region", { name: "Statement coverage for 2025/26" }),
    );
    expect(
      screen.queryByRole("link", { name: "Continue to AI review" }),
    ).toBeNull();
  });

  it("keeps the compact document list free of a parsing percentage", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
        ],
        read: 1,
        total: 2,
      }),
    );

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(container.textContent ?? "").not.toContain("%");
    expect(container.querySelector("progress")).toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("never tells the subbie to keep the tab open", async () => {
    // The pipeline is entirely server-side: kickOffStatementPipeline is awaited
    // inside the upload route and every hop is a server-to-server POST. Such a
    // warning would state a dependency that does not exist.
    answer(progress());

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent ?? "").not.toMatch(
      /tab open|stay on this page|don’t close|do not close/i,
    );
  });

  it("promises no turnaround of our own, even while quoting the AI's", async () => {
    // ⚠️ NARROWED, NOT RELAXED (22 Sep 2026). This used to ban the word
    // "minute" outright, because the only duration in play was
    // CASE_RESPONSE_TIME: a promise about OUR response, which is null until
    // Aaron sets one and must not be invented. The AI's own running time is a
    // measurement of a machine we operate, so it is now quoted, and the ban
    // that remains is the one that was ever load-bearing.
    answer(
      progress({
        restarted: true,
        read: 1,
        total: 1,
        spendLines: 3,
        merchants: 2,
        categorised: "done",
      }),
    );

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent ?? "").not.toMatch(
      /working day|by tomorrow|hear back|get back to you|we.ll be in touch/i,
    );
  });

  describe("how long the AI will be", () => {
    const reading = (over: Record<string, unknown> = {}) =>
      progress({
        files: [
          { name: "march.pdf", state: "waiting" },
          { name: "april.pdf", state: "waiting" },
          { name: "may.pdf", state: "waiting" },
          { name: "june.pdf", state: "waiting" },
        ],
        read: 0,
        total: 4,
        ...over,
      });

    it("quotes an estimate scaled to the batch while it is still reading", async () => {
      answer(reading());

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      // 4 statements at PARSE_SECONDS_PER_STATEMENT (20s) is 80 seconds,
      // rounded UP to two minutes.
      expect(
        await screen.findByText(
          "Reading 4 statements usually takes about 2 minutes.",
        ),
      ).toBeTruthy();
    });

    it("shows it at the top of the review destination too", async () => {
      answer(reading());

      render(
        <ParseProgressList
          familiesDefaultOpen={true}
          token="tok"
          presentation="destination"
        />,
      );

      expect(
        await screen.findByText(
          "Reading 4 statements usually takes about 2 minutes.",
        ),
      ).toBeTruthy();
    });

    it("takes it away once there is nothing left to wait for", async () => {
      // The whole point of the line is that it describes work in flight. Left
      // above a finished batch it would say we are still reading, which is the
      // false impression this screen is built to avoid.
      answer(
        reading({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          spendLines: 3,
          merchants: 2,
          categorised: "done",
        }),
      );

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText(/3 payments found/i)).toBeTruthy(),
      );
      expect(container.textContent ?? "").not.toMatch(/usually takes/i);
    });

    it("keeps quoting it while the sorting step is still running", async () => {
      // Reading finishes a visible stretch before the work does. An estimate
      // that vanished at `read === total` would leave the spinner on the
      // sorting card with nothing saying how long it runs for.
      answer(
        reading({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          categorised: "running",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      expect(await screen.findByText(/sorting your payments/i)).toBeTruthy();
    });
  });

  it("posts the token in the body, never in the URL", async () => {
    answer(progress());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok_secret" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/upload/parse-status");
    expect(url).not.toContain("tok_secret");
    expect(JSON.parse(String(init.body))).toEqual({ token: "tok_secret" });
  });

  it("renders nothing when there is no progress to report", async () => {
    answer({ ok: true, progress: null });

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the fetch fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the response is not ok", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false, error: "token is required" }),
    } as Response);

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("stops polling once no file is waiting", async () => {
    vi.useFakeTimers();
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("keeps polling while a file is still waiting", async () => {
    vi.useFakeTimers();
    answer(progress());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
    await vi.advanceTimersByTimeAsync(9_000);

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    vi.useRealTimers();
  });

  describe("the categorise line", () => {
    // ⚠️ Scoped to THIS LINE's own copy, never to the panel's whole text. The AI
    // disclosure above the list already says "suggests a category for each one" and
    // "nothing goes on your return until you say so", so a panel-wide /categor/i
    // assertion passes or fails on the disclosure rather than on the stage line.
    const noStageLine = () => {
      expect(screen.queryByText(/sorting the payments/i)).toBeNull();
      expect(screen.queryByText(/sorted into categories/i)).toBeNull();
    };

    it("says nothing at all while the stage is pending", async () => {
      answer(progress({ categorised: "pending" }));

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      noStageLine();
    });

    it("says nothing at all when the stage is unknown", async () => {
      // An unreadable proposal table is not evidence that nothing has happened, so
      // the screen makes no claim in either direction.
      answer(progress({ categorised: "unknown" }));

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      noStageLine();
    });

    it("says the payments are being sorted while it runs", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          categorised: "running",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/sorting your payments/i)).toBeTruthy(),
      );
    });

    it("shows a spinner beside the sorting line while it runs, not a progress claim", async () => {
      // A disabled Next control under a static line reads as a frozen page.
      // The spinner says "something is running" and nothing about how much.
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          categorised: "running",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      const status = await screen.findByText(/sorting your payments/i);
      expect(
        status.parentElement?.querySelector('[data-slot="spinner"]'),
      ).not.toBeNull();
    });

    it("shows no sorting line, and so no spinner, once categorising is done", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          categorised: "done",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/sorted into categories/i)).toBeTruthy(),
      );
      expect(screen.queryByText(/sorting the payments/i)).toBeNull();
      // Direct assertion on the spinner itself, not just the paragraph it lives
      // in — this must still fail if a future refactor ever rendered the
      // spinner unconditionally (e.g. moved out of the "running" paragraph).
      expect(document.querySelector('[data-slot="spinner"]')).toBeNull();
    });

    it("names the places ready to check once it is done", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          merchants: 19,
          categorised: "done",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(
          screen.getByText(/19 places ready for you to check/i),
        ).toBeTruthy(),
      );
    });

    it("never claims anything is agreed, applied or on the return", async () => {
      // Categorisation emits proposals and never claims; only the questions step
      // confirms one. "Ready for you to check" is the strongest true wording here.
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          merchants: 19,
          categorised: "done",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      // THE STAGE LINE ITSELF, not the panel: the AI disclosure above it legitimately
      // says "nothing goes on your return until you say so", which a panel-wide
      // assertion would trip over while proving nothing about this line.
      const line = await screen.findByText(/sorted into categories/i);
      expect(line.textContent ?? "").not.toMatch(
        /on your return|added to your|approved|confirmed|agreed|applied/i,
      );
    });

    it("keeps polling while categorising, not just while files are unread", async () => {
      // ⚠️ THE BUG THIS PINS: polling used to stop as soon as every file was read,
      // which froze the line on "sorting" and never let it reach "sorted".
      vi.useFakeTimers();
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          categorised: "running",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
      await vi.advanceTimersByTimeAsync(9_000);

      expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
      vi.useRealTimers();
    });
  });

  describe("the check-again button", () => {
    it("asks again when pressed", async () => {
      answer(progress());

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole("button", { name: /check again/i }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    });

    it("is absent once every file is read and sorted", async () => {
      // Nothing is outstanding, so there is nothing for a press to find. A control
      // that cannot change anything is a lie about control.
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          categorised: "done",
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
      expect(screen.queryByRole("button", { name: /check again/i })).toBeNull();
    });

    it("is offered while a file is still waiting", async () => {
      answer(progress());

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /check again/i }),
        ).toBeTruthy(),
      );
    });

    it("releases itself even when the request fails", async () => {
      // The one control that recovers this screen must not stay disabled exactly
      // when the screen is failing.
      answer(progress());
      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      fetchMock.mockRejectedValue(new Error("offline"));
      fireEvent.click(screen.getByRole("button", { name: /check again/i }));

      await waitFor(() =>
        expect(
          screen
            .getByRole("button", { name: /check again/i })
            .hasAttribute("disabled"),
        ).toBe(false),
      );
    });

    it("is never a per-file parse retry", async () => {
      // Re-running a failed parse fails identically AND re-discloses the document
      // to a third-party processor. The failure rows offer a re-upload instead.
      answer(
        progress({
          files: [
            { name: "march.pdf", state: "waiting" },
            { name: "may.pdf", state: "unreadable" },
          ],
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() => expect(screen.getByText("may.pdf")).toBeTruthy());
      // Exactly one BATCH-LEVEL control, and it is "Check again" — the
      // bank-statements group's own disclosure trigger is ALSO a <button>
      // (see DocumentFamilyGroup.tsx) but is a collapse toggle, never a
      // retry, so it is named out explicitly rather than raising the bare
      // button count this test used to assert.
      expect(
        screen.getAllByRole("button", { name: /check again/i }),
      ).toHaveLength(1);
      expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
      expect(screen.getByText(/send it again below/i)).toBeTruthy();
    });

    it("renders Check again through the shared Button, so it matches Next", async () => {
      answer(
        progress({
          categorised: "running",
          files: [{ name: "a.pdf", state: "waiting" }],
        }),
      );

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      const button = await screen.findByRole("button", {
        name: /check again/i,
      });
      // The shared Button stamps its own slot; a hand-rolled <button> does not.
      expect(button.getAttribute("data-slot")).toBe("button");
    });

    it("explains the result of a manual Questions-page status check", async () => {
      answer(progress());
      render(
        <ParseProgressList
          familiesDefaultOpen={true}
          token="tok"
          nextHref={null}
          explainCheckAgain
        />,
      );
      expect(
        await screen.findByText(/restarts a paused bank or card check/),
      ).toBeTruthy();
      fireEvent.click(
        await screen.findByRole("button", { name: "Check again" }),
      );
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(screen.getByText(/Document status checked/)).toBeTruthy();
    });
  });
});

/**
 * THE ENDING — the answer to "nothing happened".
 *
 * Until `/upload/<token>/questions` existed, "N places ready for you to check"
 * was the last thing that ever happened to a subbie on this screen: they were
 * told their statements were sorted and given nothing to check them with.
 * Gabriel, 10 Sep 2026, on reaching exactly that state: "That was it."
 */
describe("ParseProgressList — the link onward", () => {
  const done = () =>
    progress({
      files: [{ name: "march.pdf", state: "read" }],
      read: 1,
      total: 1,
      merchants: 19,
      categorised: "done",
    });

  // ⚠️ RENAMED (FIX 8, 15 Sep 2026): this asserts the LEGACY "check what we
  // found" anchor, which points at /questions — not the /review route the
  // old name could be misread as testing.
  it("offers the legacy 'check what we found' link to /questions once everything is sorted", async () => {
    answer(done());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    const link = await screen.findByRole("link", {
      name: /check what we found/i,
    });
    expect(link.getAttribute("href")).toBe("/upload/tok/questions");
  });

  it("offers nothing while categorisation is still running", async () => {
    // A link offered early lands on a page with no findings to show, which is
    // a worse version of the silence it is meant to fix.
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        categorised: "running",
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/sorting your payments/i)).toBeTruthy(),
    );
    expect(
      screen.queryByRole("link", { name: /check what we found/i }),
    ).toBeNull();
  });

  it("uses a plain anchor, never a client-side navigation", async () => {
    // ⛔ fbevents.js has no uninstall API, so a SOFT navigation would carry a
    // resident pixel onto a destination whose URL IS the credential — undoing
    // the leak PR #526 closed. A document navigation is what keeps the
    // suppression on /upload effective at both ends.
    answer(done());

    const { container } = render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" />,
    );

    await screen.findByRole("link", { name: /check what we found/i });
    // Next's <Link> renders an anchor too, so the guard that actually holds is
    // the source-level one in test/no-soft-nav-into-internal-routes.test.ts;
    // this pins the rendered contract from the other side.
    expect(
      container.querySelector('a[href="/upload/tok/questions"]'),
    ).toBeTruthy();
  });

  describe("one card, three families", () => {
    const threeFamilies = () =>
      progress({
        files: [
          { name: "current-account.pdf", state: "read", family: "bank" },
          { name: "visa.pdf", state: "read", family: "credit_card" },
        ],
        read: 2,
        total: 2,
        cis: {
          files: [{ name: "cis-april.pdf", state: "reconciled" }],
          receivedAt: "2026-09-10T09:00:00.000Z",
        },
      });

    /**
     * ⛔ THE ORDER IS THE REQUIREMENT, NOT JUST THE GROUPING. *"The card should
     * have three collapsible groups in this order: Bank statements, CIS
     * statements, then credit card statements."* (Gabriel, 21 Sep 2026.)
     * Asserting only that all three exist would pass against the old layout's
     * order and against any future reshuffle, so this reads their positions off
     * the rendered document rather than checking presence three times.
     */
    it("orders the groups bank, CIS, then credit card", async () => {
      answer(threeFamilies());

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      // Read in document order off the rendered text, so a reshuffle fails
      // here rather than being absorbed by three independent presence checks.
      const text = container.textContent ?? "";
      const bankAt = text.indexOf("Bank statements");
      const cisAt = text.indexOf("CIS statements");
      const cardAt = text.indexOf("Credit card statements");
      expect(bankAt).toBeGreaterThan(-1);
      expect(cisAt).toBeGreaterThan(bankAt);
      expect(cardAt).toBeGreaterThan(cisAt);
    });

    /**
     * The CIS group used to live in its own `<section data-slot="cis-received">`
     * ABOVE the bank card, so "one card" is pinned by that section being gone
     * AND by all three families sharing one ancestor — either alone would pass
     * against a half-done move.
     */
    it("puts all three groups inside a single card", async () => {
      answer(threeFamilies());

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      expect(container.querySelector('[data-slot="cis-received"]')).toBeNull();

      const cisGroup = screen.getByRole("button", { name: /cis statements/i });
      const bankGroup = screen.getByRole("button", {
        name: "Toggle Bank statements",
      });
      const card = cisGroup.closest(".bg-card");
      expect(card).not.toBeNull();
      expect(card?.contains(bankGroup)).toBe(true);
    });

    /**
     * *"Add a loading animation next to each CIS statement, like the ones for
     * credit card and bank statements."* The spinner is `FileStateMark`'s
     * `waiting` arm, whose accessible name is "Reading <file>" — so this fails
     * against a CIS row that renders text only, which is what it did before.
     */
    it("marks a CIS statement still being read with the shared spinner", async () => {
      answer(
        progress({
          files: [],
          total: 0,
          cis: {
            files: [
              { name: "cis-april.pdf", state: "reading" },
              { name: "cis-may.pdf", state: "reconciled" },
            ],
            receivedAt: "2026-09-10T09:00:00.000Z",
          },
        }),
      );

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      const spinner = screen.getByLabelText("Reading cis-april.pdf");
      expect(spinner.classList.contains("animate-spin")).toBe(true);
      // The read one gets the tick, not a second spinner.
      expect(screen.getByLabelText("cis-may.pdf has been read")).toBeTruthy();
      expect(container.querySelectorAll(".animate-spin")).toHaveLength(1);
    });

    /**
     * ⛔ THE ENDPOINT IS THE ASSERTION. A CIS batch posted to
     * `/api/bank-statements/submit-by-token` would be stored as a BANK
     * statement and reconciled against the bank identity — it uses the same
     * `files` field name, so a test that only checked the field would pass
     * against exactly that bug.
     */
    it("sends added CIS statements to the CIS route, not the bank one", async () => {
      answer(threeFamilies());

      render(
        <ParseProgressList
          familiesDefaultOpen={true}
          token="tok"
          showAddMore
        />,
      );

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Add more CIS statements" }),
      );

      // The trigger's aria-label and the drop zone's own prompt read the same,
      // so target the file input specifically rather than by accessible name.
      const input = await waitFor(() => {
        const node = document.querySelector('input[type="file"]');
        if (!node) throw new Error("no file input yet");
        return node;
      });
      fireEvent.change(input, {
        target: {
          files: [new File(["x"], "cis-june.pdf", { type: "application/pdf" })],
        },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Send" }));

      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(
            (call) => call[0] === "/api/cis-documents/statements-by-token",
          ),
        ).toBe(true),
      );
      const posted = fetchMock.mock.calls.find(
        (call) => call[0] === "/api/cis-documents/statements-by-token",
      );
      const body = posted?.[1]?.body as FormData;
      expect(body.get("token")).toBe("tok");
      expect((body.getAll("files")[0] as File).name).toBe("cis-june.pdf");
    });
  });

  describe("the CIS statements we already hold", () => {
    const cis = (over: Record<string, unknown> = {}) => ({
      files: [{ name: "cis-april.pdf" }, { name: "cis-may.pdf" }],
      receivedAt: "2026-09-10T09:00:00.000Z",
      ...over,
    });

    it("names them, so a subbie who just uploaded can see they landed", async () => {
      answer(progress({ cis: cis() }));

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      expect(screen.getByText("cis-may.pdf")).toBeTruthy();
      expect(screen.getByText(/sent 10 september 2026/i)).toBeTruthy();
    });

    it("still says we have them when the names could not be listed", async () => {
      // The row proves the arrival; the listing merely failed. Silence here would
      // read as "we never got them".
      answer(progress({ cis: cis({ files: [] }) }));

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/we’ve got your cis statements/i)).toBeTruthy(),
      );
      // FIX 4, 15 Sep 2026: the heading directly above that reassurance must
      // not contradict it by reading "CIS statements (0)".
      expect(
        screen.getByRole("button", { name: /cis statements/i }).textContent,
      ).not.toContain("(0)");
    });

    it("still shows the card, and the AI disclosure, when nothing else arrived", async () => {
      /**
       * ⚠️ THIS TEST ASSERTED THE OPPOSITE UNTIL 21 SEP 2026, on a premise that
       * had gone stale: "CIS statements go through no parse pipeline, so the AI
       * disclosure and the per-file states below it would both be claims about
       * work that is not happening." CIS parsing was automated — there is a
       * pipeline, a lease and a sweep — so the disclosure is TRUE for a CIS-only
       * case, and withholding it would be the dishonest direction: a subbie
       * whose only documents are being sent to a model would be shown no notice
       * that any model was involved.
       *
       * It also had to change mechanically: the CIS group now lives inside the
       * one document card, which is gated on `hasBank || cis`, so a CIS-only
       * case renders that card rather than a separate one.
       */
      answer(progress({ files: [], total: 0, cis: cis() }));

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      expect(screen.getByText(/our ai reads every statement/i)).toBeTruthy();
      // No bank files, so no "0 of 0 statements read" under it: that line is
      // still gated on there being something to report.
      expect(screen.queryByText(/statements read/i)).toBeNull();
    });

    it("renders nothing at all when neither half has anything", async () => {
      answer(progress({ files: [], total: 0, cis: null }));

      const { container } = render(
        <ParseProgressList familiesDefaultOpen={true} token="tok" />,
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(container.firstChild).toBeNull();
    });

    it("never polls on CIS files carrying no state", async () => {
      /**
       * ⚠️ THE REASON IS NARROWER THAN IT WAS. This said "there is no CIS
       * pipeline, so a second request could never learn anything new", which
       * stopped being true when CIS parsing was automated: a CIS file that is
       * `waiting` or `reading` DOES get polled for, exactly like a bank one.
       * What must never be polled for is a file with no state at all, and a
       * response flagged `stateReadFailed` — nothing is scheduled to change
       * either, so a case holding only those would poll for ever. The fixture
       * below is the stateless kind, which is what this pins.
       */
      vi.useFakeTimers();
      answer(progress({ files: [], total: 0, cis: cis() }));

      render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
      await vi.advanceTimersByTimeAsync(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
    });
  });
});

/**
 * THE NEXT GATE — added 15 Sep 2026 when the auto-advance effect above was
 * deleted (both production mounters already passed `autoAdvance={false}`, so
 * its removal changed no live behaviour; see the deleted "auto-advance"
 * describe block this replaces). "The subbie should press Next" is now
 * delivered by this prop instead of by a navigation fired on mount.
 */
describe("the Next gate (nextHref)", () => {
  it("renders no Next at all without a nextHref", async () => {
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(await screen.findByText("march.pdf")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /next/i })).toBeNull();
    // A plausible wrong implementation renders Next unconditionally once
    // categorisation is done, ignoring the prop entirely — that mutant would
    // still pass the line above, so it must also render no disabled Next.
    expect(screen.queryByRole("button", { name: /next/i })).toBeNull();
  });

  it("disables the Questions control while sorting continues", async () => {
    answer(progress({ categorised: "running" }));
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
        nextHref="/upload/tok/questions"
      />,
    );

    const next = await screen.findByRole("button", {
      name: "Continue to Questions",
    });
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.queryByRole("link", { name: "Continue to Questions" }),
    ).toBeNull();
  });

  it("enables Next once categorisation reports done", async () => {
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
        nextHref="/upload/tok/questions"
      />,
    );

    const next = await screen.findByRole("link", {
      name: "Continue to Questions",
    });
    expect(next.getAttribute("href")).toBe("/upload/tok/questions");
    const reviewCard = next.closest('[data-slot="ai-review-progress"]');
    const bar = screen.getByRole("progressbar", {
      name: "Document parsing progress",
    });
    expect(reviewCard?.contains(bar)).toBe(true);
    expect(next.closest('[data-slot="processing-actions"]')).toBeTruthy();
    expect(
      bar.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Sorting" })).toBeNull();
    // The disabled button must be GONE, not merely enabled: a mutant that
    // renders both would still pass a bare "link exists" assertion.
    expect(
      screen.queryByRole("button", { name: "Continue to Questions" }),
    ).toBeNull();
  });

  it("disables Questions when completion is unknown", async () => {
    answer(progress({ categorised: "unknown" }));
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
        nextHref="/upload/tok/questions"
      />,
    );

    const next = await screen.findByRole("button", {
      name: "Continue to Questions",
    });
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.queryByRole("link", { name: "Continue to Questions" }),
    ).toBeNull();
  });

  // CONTROLLER RULING 8: ONE ONWARD CONTROL, NEVER TWO THAT DISAGREE. Without
  // this, `/upload/[token]/bank` would show BOTH the legacy "Check what we
  // found" anchor (straight to /questions) AND the new Next button (to
  // /review) once the stepped flag is on — and they would disagree about
  // where a subbie goes next.
  it("replaces the legacy 'Check what we found' anchor rather than adding to it", async () => {
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        merchants: 19,
        categorised: "done",
      }),
    );
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
        nextHref="/upload/tok/review"
      />,
    );

    await screen.findByRole("link", { name: "Continue to Questions" });
    // A plausible wrong implementation renders the Next control ADDITIVELY,
    // leaving the old anchor in place beside it — that mutant would still
    // pass a bare "Next exists" assertion, so this checks the anchor by its
    // own distinct name instead.
    expect(
      screen.queryByRole("link", { name: /check what we found/i }),
    ).toBeNull();
  });

  // THE THIRD STATE. `nextHref` is deliberately `string | null | undefined`,
  // and `null` is not a tidier way of writing "omitted": omitted means legacy
  // behaviour (the anchor), `null` means TERMINAL (neither control).
  //
  // The questions step needs it. It mounts this panel read-only so a subbie can
  // still see what happened to their documents, and the legacy anchor points at
  // `/questions` — so on that page it rendered a primary button linking to the
  // page the reader was already on. The guard was `!nextHref`, which is true
  // for `null` as well as for omitted, so this case needs its own test: a
  // mutant that reverts to falsiness passes every OTHER test in this block.
  it("renders NEITHER control when the caller says the step is terminal", async () => {
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        merchants: 19,
        categorised: "done",
      }),
    );
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        nextHref={null}
      />,
    );

    // Wait for the panel to actually paint, so the two absence assertions below
    // cannot pass simply because nothing has rendered yet.
    await screen.findByText(/march\.pdf/i);
    expect(
      screen.queryByRole("link", { name: /check what we found/i }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: /next/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /next/i })).toBeNull();
  });
});

/**
 * TASK 7, 15 SEP 2026: "On the Bank documents page, please hide the CIS
 * statements that were sent in the previous step." (Gabriel, staging.)
 * `progress.cis` is untouched either way — only whether THIS mount draws the
 * section changes.
 */
describe("showCis", () => {
  const withCis = () =>
    progress({
      cis: {
        files: [{ name: "cis-april.pdf" }],
        receivedAt: "2026-09-10T09:00:00.000Z",
      },
    });

  it("renders the CIS section by default", async () => {
    answer(withCis());
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(await screen.findByText("cis-april.pdf")).toBeTruthy();
  });

  it("hides the CIS section when showCis is false, the bank page's own mount", async () => {
    answer(withCis());
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        showCis={false}
      />,
    );

    // The bank half still renders (its own "waiting to be read" row), so this
    // proves the CIS section specifically was suppressed rather than the
    // component rendering nothing at all.
    await waitFor(() =>
      expect(screen.getByText(/waiting to be read/i)).toBeTruthy(),
    );
    expect(screen.queryByText("cis-april.pdf")).toBeNull();
    expect(screen.queryByText(/cis statements/i)).toBeNull();
  });

  // Without this, `showCis={false}` on a lead with CIS but no bank statements
  // yet would render an empty shell rather than the "nothing to report" null
  // the component promises everywhere else.
  it("renders nothing at all when CIS is the only thing held and showCis is false", async () => {
    answer(
      progress({
        files: [],
        total: 0,
        cis: {
          files: [{ name: "cis-april.pdf" }],
          receivedAt: "2026-09-10T09:00:00.000Z",
        },
      }),
    );

    const { container } = render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        showCis={false}
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });
});

/**
 * FIX 3, 15 Sep 2026: the questions step mounts its own copy of
 * `BlockedDocumentsNotice`, built from a different source (the categorise
 * verdict, not this poll response), so this mount's own copy must be
 * suppressible to avoid two notices that could disagree.
 */
describe("showBlocked", () => {
  const blocked = () =>
    progress({
      files: [{ name: "march.pdf", state: "read" }],
      read: 1,
      total: 1,
      blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
    });

  it("renders its own blocked-documents notice by default", async () => {
    answer(blocked());
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(
      await screen.findByText(/some of your documents could not be used/i),
    ).toBeTruthy();
  });

  it("still renders it on the review destination, where its old card was deleted", async () => {
    // ⛔ THE REGRESSION THIS EXISTS FOR. The notice used to sit inside
    // "Checking it adds up"; removing that card (22 Sep 2026) would have taken
    // the only report of an unusable document with it, turning a named failure
    // into a silent one.
    answer(blocked());
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="destination"
      />,
    );

    expect(
      await screen.findByText(/some of your documents could not be used/i),
    ).toBeTruthy();
  });

  it("suppresses its own notice when showBlocked is false, the questions page's own mount", async () => {
    answer(blocked());
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        showBlocked={false}
      />,
    );

    // The bank half still renders, so this proves the notice specifically
    // was suppressed rather than the component rendering nothing at all.
    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(
      screen.queryByText(/some of your documents could not be used/i),
    ).toBeNull();
  });
});

/**
 * TASK 7: `CustomerFileView.family` groups the per-file list into up to three
 * collapsible sections — see DocumentFamilyGroup.tsx. A family with no files
 * renders no group at all.
 */
describe("grouped by family", () => {
  it("puts a bank file under 'Bank statements' and a credit-card file under 'Credit card statements'", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read", family: "bank" },
          { name: "visa.pdf", state: "read", family: "credit_card" },
        ],
        read: 2,
        total: 2,
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    // `DocumentFamilyGroup` is now a thin wrapper over `CollapsibleSection`
    // (16 Sep 2026), which stamps `data-slot="collapsible-section"` on its
    // root rather than `document-family-group`.
    const bankGroup = (
      await screen.findByRole("button", { name: "Toggle Bank statements" })
    ).closest('[data-slot="collapsible-section"]');
    const cardGroup = screen
      .getByRole("button", { name: /credit card statements/i })
      .closest('[data-slot="collapsible-section"]');

    // Each file sits under ITS OWN group, never the other's — a plausible
    // wrong implementation renders both files under a single shared list
    // that merely carries two headings above it.
    expect(bankGroup?.textContent).toContain("march.pdf");
    expect(bankGroup?.textContent).not.toContain("visa.pdf");
    expect(cardGroup?.textContent).toContain("visa.pdf");
    expect(cardGroup?.textContent).not.toContain("march.pdf");
  });

  /**
   * ⛔ THE DEFAULT IS THE WHOLE POINT OF THESE TWO. This component has four
   * mounts, and one of them is the bank step, which renders the full
   * `StatementUploadForm` forty lines below it. A default-on "Add more" would
   * put two ways to send a bank statement on that one screen, the smaller of
   * which drops the account label and period the bigger one asks for — and it
   * would arrive there by default rather than by anyone deciding it should.
   *
   * ⚠️ Note the query: "Add more bank statements" also matches a loose
   * /bank statements/i, which is the disclosure trigger's own name, so the
   * group queries elsewhere in this file only stay unambiguous while
   * `showAddMore` is off. Ask for the full name when both are rendered.
   */
  it("offers no Add more control unless the caller asks for one", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read", family: "bank" },
          { name: "visa.pdf", state: "read", family: "credit_card" },
        ],
        read: 2,
        total: 2,
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await screen.findByRole("button", { name: "Toggle Bank statements" });
    expect(screen.queryByRole("button", { name: /add more/i })).toBeNull();
  });

  it("offers Add more under BOTH families when the caller asks for one", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read", family: "bank" },
          { name: "visa.pdf", state: "read", family: "credit_card" },
        ],
        uploads: [
          {
            receivedAt: null,
            bankAccount: { id: "bank-1", label: "Bank account 1" },
            files: [{ name: "march.pdf", state: "read", family: "bank" }],
          },
          {
            receivedAt: null,
            cardAccount: { id: "card-1", label: "Credit card 1" },
            files: [{ name: "visa.pdf", state: "read", family: "credit_card" }],
          },
        ],
        read: 2,
        total: 2,
      }),
    );

    render(
      <ParseProgressList familiesDefaultOpen={true} token="tok" showAddMore />,
    );

    // Each control sits inside ITS OWN family's panel. A single shared button,
    // or two both scoped to the same family, would post a card statement as a
    // bank statement — which reconciles perfectly while recording every
    // purchase as income.
    const addMore = await screen.findAllByRole("button", {
      name: /Add more documents for/i,
    });
    expect(addMore).toHaveLength(2);
    const bankGroup = addMore[0].closest('[data-document-family="bank"]');
    const cardGroup = addMore[1].closest(
      '[data-document-family="credit_card"]',
    );

    expect(bankGroup?.textContent).toContain("march.pdf");
    expect(cardGroup?.textContent).toContain("visa.pdf");
    expect(bankGroup).not.toBe(cardGroup);
  });

  it("renders no credit-card group at all when nothing is one", async () => {
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read", family: "bank" }],
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    await screen.findByText("march.pdf");
    expect(
      screen.queryByRole("button", { name: /credit card statements/i }),
    ).toBeNull();
  });

  it("counts each group by how many of ITS OWN files it holds, not the batch total", async () => {
    answer(
      progress({
        files: [
          { name: "jan.pdf", state: "read", family: "bank" },
          { name: "feb.pdf", state: "read", family: "bank" },
          { name: "visa.pdf", state: "read", family: "credit_card" },
        ],
        read: 3,
        total: 3,
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(await screen.findByText("Bank statements (2)")).toBeTruthy();
    expect(screen.getByText("Credit card statements (1)")).toBeTruthy();
  });

  // A response from before `family` existed at all (a tab open across the
  // deploy that shipped it) must not lose files out of every group.
  it("defaults a file with no family at all to the bank group", async () => {
    answer(progress({ files: [{ name: "march.pdf", state: "read" }] }));

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(
      await screen.findByRole("button", { name: "Toggle Bank statements" }),
    ).toBeTruthy();
    expect(screen.getByText("march.pdf")).toBeTruthy();
  });
});

/**
 * TASK 7: *"There should be a small loading animation next to each file
 * being analyzed by AI. Once it has been analyzed, a checkmark or something
 * similar can be shown, similar to websites like TinyPNG."* (Gabriel,
 * staging, 15 Sep 2026.)
 */
describe("the per-file state mark", () => {
  it("shows a spinner beside a file still being read", async () => {
    answer(
      progress({
        files: [
          { name: "jan.pdf", state: "waiting", reason: null, family: "bank" },
        ],
      }),
    );
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
    expect(await screen.findByLabelText(/reading jan.pdf/i)).toBeTruthy();
  });

  it("shows a tick beside a file that has been read", async () => {
    answer(
      progress({
        files: [
          { name: "jan.pdf", state: "read", reason: null, family: "bank" },
        ],
        read: 1,
      }),
    );
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
    expect(await screen.findByLabelText(/jan.pdf has been read/i)).toBeTruthy();
  });

  it("shows neither on a file that could not be used", async () => {
    answer(
      progress({
        files: [
          {
            name: "jan.pdf",
            state: "unreadable",
            reason: "figures_missing",
            family: "credit_card",
          },
        ],
      }),
    );
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
    await screen.findByText("jan.pdf");
    expect(screen.queryByLabelText(/reading jan.pdf/i)).toBeNull();
    expect(screen.queryByLabelText(/jan.pdf has been read/i)).toBeNull();
  });

  // The spinner must be an ANIMATION THAT CAN BE TURNED OFF, never one that
  // cannot: `motion-reduce:animate-none` is the Tailwind idiom this repo
  // already uses for other CSS-driven spinners.
  it("marks the spinner motion-reduce-safe", async () => {
    answer(
      progress({
        files: [
          { name: "jan.pdf", state: "waiting", reason: null, family: "bank" },
        ],
      }),
    );
    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);
    const spinner = await screen.findByLabelText(/reading jan.pdf/i);
    expect(spinner.getAttribute("class") ?? "").toContain(
      "motion-reduce:animate-none",
    );
  });
});

/**
 * The questions step's two requests (Gabriel, staging, 21 Sep 2026): land the
 * document groups collapsed, and stop the heading saying we are still reading
 * once we have finished.
 */
describe("ParseProgressList — the finished state", () => {
  /** Everything read and categorised: what the questions step normally shows. */
  const finished = () =>
    progress({
      files: [
        { name: "jan.pdf", state: "read", reason: null, family: "bank" },
        {
          name: "visa.pdf",
          state: "read",
          reason: null,
          family: "credit_card",
        },
      ],
      read: 2,
      total: 2,
      spendLines: 16,
      merchants: 3,
      categorised: "done",
    });

  it("collapses every family when the mount asks for it", async () => {
    answer(finished());

    render(<ParseProgressList token="tok" familiesDefaultOpen={false} />);

    // The headings stay: this collapses the lists, it does not remove them,
    // and a subbie must still be able to open one.
    await screen.findByText("Bank statements (1)");
    expect(screen.getByText("Credit card statements (1)")).toBeTruthy();
    expect(screen.queryByText("jan.pdf")).toBeNull();
    expect(screen.queryByText("visa.pdf")).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: /toggle bank statements/i }),
    );
    expect(screen.getByText("jan.pdf")).toBeTruthy();
  });

  // ⛔ THE OTHER HALF, AND THE ONE A PLAUSIBLE WRONG IMPLEMENTATION BREAKS:
  // hard-coding `defaultOpen={false}` on the groups themselves would pass the
  // test above while silently collapsing the review and bank steps, whose
  // whole subject IS the list.
  it("honours an explicit open override", async () => {
    answer(finished());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(await screen.findByText("jan.pdf")).toBeTruthy();
    expect(screen.getByText("visa.pdf")).toBeTruthy();
  });

  it("says the statements have been read once reading and checking are done", async () => {
    answer(finished());

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(
      await screen.findByText(/statements we’ve read and checked/i),
    ).toBeTruthy();
    expect(screen.queryByText("Reading your statements")).toBeNull();
    // The disclosure survives the tense change: it is what `Proposal` vs
    // `Confirmed` guarantees, so it is as true after categorising as during.
    expect(
      screen.getByText(/nothing goes on your return until you say so/i),
    ).toBeTruthy();
  });

  // ⚠️ BOTH HALVES OF THE GATE, ONE TEST EACH. A heading announcing that we
  // have read everything while a file is still in flight is the copy defect
  // this journey spent 15 Sep 2026 removing, and either condition alone would
  // let it through.
  it("keeps the present tense while a file is still being read", async () => {
    answer(
      progress({
        files: [
          { name: "jan.pdf", state: "read", reason: null, family: "bank" },
          { name: "feb.pdf", state: "waiting", reason: null, family: "bank" },
        ],
        read: 1,
        total: 2,
        categorised: "done",
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(await screen.findByText("Reading your statements")).toBeTruthy();
    expect(screen.queryByText(/we’ve read and checked/i)).toBeNull();
  });

  it("keeps the present tense while categorising is still running", async () => {
    answer(
      progress({
        files: [
          { name: "jan.pdf", state: "read", reason: null, family: "bank" },
        ],
        read: 1,
        total: 1,
        categorised: "running",
      }),
    );

    render(<ParseProgressList familiesDefaultOpen={true} token="tok" />);

    expect(await screen.findByText("Reading your statements")).toBeTruthy();
    expect(screen.queryByText(/we’ve read and checked/i)).toBeNull();
  });
});

it("waits for CIS completion despite finished sorting, then refreshes the stepper", async () => {
  const pending = progress({
    files: [{ name: "bank.pdf", family: "bank", state: "read" }],
    read: 1,
    total: 2,
    categorised: "done",
    reviewComplete: false,
    cis: { files: [{ name: "cis.pdf", state: "reading" }], receivedAt: null },
  });
  const done = progress({
    ...pending.progress,
    read: 2,
    reviewComplete: true,
    cis: {
      files: [{ name: "cis.pdf", state: "reconciled" }],
      receivedAt: null,
    },
  });
  fetchMock
    .mockResolvedValueOnce({ ok: true, json: async () => pending })
    .mockResolvedValue({ ok: true, json: async () => done });
  render(
    <ParseProgressList
      familiesDefaultOpen={true}
      token="tok"
      presentation="destination"
      nextHref="/upload/tok/questions"
    />,
  );
  const disabled = await screen.findByRole("button", {
    name: "Continue to Questions",
  });
  expect(disabled.getAttribute("aria-disabled")).toBe("true");
  expect(
    screen.queryByRole("link", { name: "Continue to Questions" }),
  ).toBeNull();
  fireEvent.click(disabled);
  expect(
    screen.getByRole("status", {
      name: "Requirements to continue to Questions",
    }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await screen.findByRole("link", { name: "Continue to Questions" });
  expect(
    screen.queryByRole("status", {
      name: "Requirements to continue to Questions",
    }),
  ).toBeNull();
  expect(navigation.refresh).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  "refreshes the AI review after upload and opens the walkthrough when enabled (%s)",
  async (withVideo) => {
    localStorage.clear();
    const scroll = vi.fn();
    const originalScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      fetchMock.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () =>
          url === "/api/upload/parse-status"
            ? progress({
                cis: {
                  files: [{ name: "cis.pdf", state: "waiting" }],
                  receivedAt: null,
                },
              })
            : url === "/api/journey-video"
              ? { url: "https://youtu.be/4TYv2PhG89A" }
              : { ok: true, id: "batch-new" },
      }));
      const manager = (
        <ParseProgressList
          familiesDefaultOpen={true}
          token="tok"
          presentation="documents"
          showAddMore
          initiallyEmpty
          nextHref="/upload/tok/questions"
        />
      );
      render(
        withVideo ? (
          <JourneyVideoProvider caseId="upload-case">
            <JourneyVideoTrigger />
            {manager}
          </JourneyVideoProvider>
        ) : (
          manager
        ),
      );
      const card = await waitFor(() => {
        const element = document.getElementById("ai-review");
        if (!element) throw new Error("AI review card is missing");
        return element;
      });
      const trigger = await screen.findByRole("button", {
        name: /add another bank account/i,
      });
      if (trigger.getAttribute("aria-expanded") !== "true")
        fireEvent.click(trigger);
      const input = await waitFor(() => {
        const element = screen
          .getByRole("group", { name: "Add another bank account" })
          .querySelector('input[type="file"]');
        expect(element).toBeTruthy();
        return element as HTMLInputElement;
      });
      pick(input, [pdf("new.pdf")]);
      const fieldset = input.closest("fieldset");
      if (!fieldset) throw new Error("Upload fieldset is missing");
      const upload = within(fieldset);
      fireEvent.click(
        upload.getByRole("checkbox", { name: /i agree to quibo/i }),
      );
      fireEvent.click(upload.getByRole("button", { name: /^send/i }));
      if (withVideo) {
        await screen.findByTitle("Quibo video walkthrough");
        expect(screen.getByRole("dialog")).toBeTruthy();
      } else {
        await waitFor(() => expect(document.activeElement).toBe(card));
      }
      expect(scroll).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "start",
      });
      expect(navigation.refresh).toHaveBeenCalled();
      expect(
        fetchMock.mock.calls.filter(
          ([url]) => url === "/api/upload/parse-status",
        ).length,
      ).toBeGreaterThan(1);
      expect(
        fetchMock.mock.calls.some(
          ([url]) => url === "/api/bank-statements/submit-by-token",
        ),
      ).toBe(true);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScroll;
    }
  },
);

it.each([false, true])(
  "keeps the AI status visible and requires CIS uploads before Questions (CIS present: %s)",
  async (hasCis) => {
    answer(
      progress({
        files: [{ name: "bank.pdf", family: "bank", state: "read" }],
        read: 1,
        total: 1,
        categorised: "done",
        reviewComplete: true,
        cis: hasCis
          ? {
              files: [{ name: "cis.pdf", state: "reconciled" }],
              receivedAt: null,
            }
          : null,
      }),
    );
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        token="tok"
        presentation="documents"
        nextHref="/upload/tok/questions"
      />,
    );
    await screen.findByText("bank.pdf");
    expect(document.getElementById("ai-review")).toBeTruthy();
    if (hasCis) {
      expect(
        screen
          .getByRole("link", { name: "Continue to Questions" })
          .getAttribute("href"),
      ).toBe("/upload/tok/questions");
    } else {
      expect(
        screen
          .getByRole("button", {
            name: "Continue to Questions",
          })
          .getAttribute("aria-disabled"),
      ).toBe("true");
      expect(
        screen.queryByRole("link", { name: "Continue to Questions" }),
      ).toBeNull();
    }
  },
);

it("requires a bank statement even when credit card and CIS review is complete", async () => {
  answer(
    progress({
      files: [{ name: "card.pdf", family: "credit_card", state: "read" }],
      read: 2,
      total: 2,
      categorised: "done",
      reviewComplete: true,
      cis: {
        files: [{ name: "cis.pdf", state: "reconciled" }],
        receivedAt: null,
      },
    }),
  );
  render(
    <ParseProgressList
      familiesDefaultOpen={true}
      token="tok"
      presentation="documents"
      nextHref="/upload/tok/questions"
    />,
  );
  await screen.findByText("card.pdf");
  expect(
    screen
      .getByRole("button", {
        name: "Continue to Questions",
      })
      .getAttribute("aria-disabled"),
  ).toBe("true");
  expect(
    screen.queryByText(/send your bank and cis statements to continue/i),
  ).toBeNull();
  const next = screen.getByRole("button", { name: "Continue to Questions" });
  await userEvent.click(next);
  const warning = screen.getByRole("status", {
    name: "Requirements to continue to Questions",
  });
  expect(warning.textContent).toMatch(/upload at least one bank statement/i);
  expect(warning.textContent).not.toMatch(/upload at least one CIS statement/i);
  expect(warning.querySelector("svg")).toBeTruthy();
});

it("puts refresh before removal on bank and CIS rows and refreshes the existing status poll", async () => {
  const body = progress({
    files: [{ name: "bank.pdf", state: "read", removeRef: "bank-ref" }],
    read: 1,
    total: 2,
    cis: {
      files: [{ name: "cis.pdf", state: "failed", removeRef: "cis-ref" }],
      receivedAt: null,
    },
  });
  answer(body);
  render(
    <ParseProgressList
      familiesDefaultOpen={true}
      token="tok"
      presentation="documents"
      nextHref="/upload/tok/questions"
    />,
  );
  const refresh = await screen.findByRole("button", {
    name: "Check again: bank.pdf",
  });
  const trash = screen.getByRole("button", {
    name: "Remove bank.pdf from this return",
  });
  expect(refresh.closest("li")).toBe(trash.closest("li"));
  expect(
    refresh.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Check again: cis.pdf" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  const before = fetchMock.mock.calls.length;
  fireEvent.click(refresh);
  await waitFor(() =>
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before),
  );
  expect(
    fetchMock.mock.calls.every(([url]) => url === "/api/upload/parse-status"),
  ).toBe(true);
  fireEvent.click(
    screen.getByRole("button", { name: "Remove cis.pdf from this return" }),
  );
  expect(
    await screen.findByRole("dialog", {
      name: "Remove cis.pdf from this return?",
    }),
  ).toBeTruthy();
  expect(
    fetchMock.mock.calls.some(
      ([url]) => url === "/api/upload/document-files/remove",
    ),
  ).toBe(false);
});

it("shows all missing required documents on a blocked click and keyboard activation", async () => {
  answer(
    progress({
      files: [{ name: "card.pdf", family: "credit_card", state: "read" }],
      read: 1,
      total: 1,
      categorised: "done",
      reviewComplete: false,
      cis: null,
    }),
  );
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      nextHref="/upload/tok/questions"
    />,
  );
  const next = await screen.findByRole("button", {
    name: "Continue to Questions",
  });
  expect(
    screen.queryByRole("status", {
      name: "Requirements to continue to Questions",
    }),
  ).toBeNull();
  next.focus();
  await userEvent.keyboard("{Enter}");
  const warning = screen.getByRole("status", {
    name: "Requirements to continue to Questions",
  });
  expect(warning.textContent).toMatch(/upload at least one bank statement/i);
  expect(warning.textContent).toMatch(/upload at least one CIS statement/i);
  expect(
    screen.queryByRole("link", { name: "Continue to Questions" }),
  ).toBeNull();
});

it("uses account ownership for polling, opening and failed-file decisions", async () => {
  answer(
    progress({
      categorised: "done",
      files: [
        {
          name: "failed.pdf",
          state: "failed",
          family: "bank",
          reason: "unreadable",
          openRef: "open-ref",
          holdRef: "hold-ref",
        },
      ],
    }),
  );
  render(
    <ParseProgressList
      ownership={{ kind: "session", leadId: "mine" }}
      presentation="documents"
      familiesDefaultOpen
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "failed.pdf" })).toBeTruthy(),
  );
  const poll = fetchMock.mock.calls.find(
    ([url]) => url === "/api/upload/parse-status",
  );
  expect(JSON.parse(poll?.[1].body)).toEqual({
    ownership: { kind: "session", leadId: "mine" },
  });
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true, url: "https://example.com/private" }),
  });
  const windowOpen = vi.spyOn(window, "open").mockReturnValue({
    opener: null,
    location: { href: "" },
    close: vi.fn(),
  } as unknown as Window);
  fireEvent.click(screen.getByRole("button", { name: "failed.pdf" }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/dashboard/documents/file-url",
      expect.objectContaining({
        body: JSON.stringify({
          ownership: { kind: "session", leadId: "mine" },
          fileRef: "open-ref",
        }),
      }),
    ),
  );
  windowOpen.mockRestore();
});

it("offers bank PDF help next to the empty Documents bank uploader", async () => {
  answer(progress({ files: [], total: 0, cis: null }));
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      showAddMore
      initiallyEmpty
    />,
  );
  const bank = await screen.findByRole("button", {
    name: "Toggle Bank statements",
  });
  const section = bank.closest('[data-slot="collapsible-section"]');
  if (!section) throw new Error("Missing bank section");
  expect(
    within(section as HTMLElement).getByRole("button", {
      name: "How do I download my bank statements?",
    }),
  ).toBeTruthy();
  expect(
    screen.getAllByRole("button", {
      name: "How do I download my bank statements?",
    }),
  ).toHaveLength(1);
});

it("keeps one bank PDF help control for multiple bank accounts and read-only review", async () => {
  answer(
    progress({
      files: [
        { name: "one.pdf", state: "read", family: "bank" },
        { name: "two.pdf", state: "read", family: "bank" },
      ],
      uploads: [
        {
          receivedAt: null,
          bankAccount: { id: "bank-1", label: "Account 1" },
          files: [{ name: "one.pdf", state: "read", family: "bank" }],
        },
        {
          receivedAt: null,
          bankAccount: { id: "bank-2", label: "Account 2" },
          files: [{ name: "two.pdf", state: "read", family: "bank" }],
        },
      ],
      read: 2,
      total: 2,
    }),
  );
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      familiesDefaultOpen
    />,
  );
  await screen.findByText("Account 2");
  expect(
    screen.getAllByRole("button", {
      name: "How do I download my bank statements?",
    }),
  ).toHaveLength(1);
});

it("does not offer bank PDF help when only a CIS family is shown", async () => {
  answer(
    progress({
      files: [],
      total: 0,
      cis: { files: [{ name: "cis.pdf", state: "read" }], receivedAt: null },
    }),
  );
  render(<ParseProgressList token="tok" presentation="documents" />);
  await screen.findByRole("button", { name: "Toggle CIS statements" });
  expect(
    screen.queryByRole("button", {
      name: "How do I download my bank statements?",
    }),
  ).toBeNull();
});

it("shows empty uploaders without account buttons", async () => {
  answer(progress({ files: [], total: 0, cis: null }));
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      showAddMore
      initiallyEmpty
    />,
  );
  await screen.findByRole("heading", { name: "Your documents" });
  expect(
    screen
      .getByRole("button", { name: "Toggle Bank statements" })
      .getAttribute("aria-expanded"),
  ).toBe("true");
  expect(
    screen
      .getByRole("button", { name: "Toggle CIS statements" })
      .getAttribute("aria-expanded"),
  ).toBe("false");
  expect(
    screen
      .getByRole("button", { name: "Toggle Credit card statements" })
      .getAttribute("aria-expanded"),
  ).toBe("false");
  expect(
    screen.queryByRole("button", { name: "Add a bank account" }),
  ).toBeNull();
  expect(screen.getByText("Upload bank statements")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Toggle CIS statements" }),
  );
  expect(screen.getByText("Add more CIS statements")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Add more CIS statements" }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Toggle Credit card statements" }),
  );
  expect(screen.getByText("Upload credit card statements")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Add a credit card" }),
  ).toBeNull();
});

it.each(["bank", "cis", "credit_card"])(
  "does not auto-open the walkthrough with only %s uploaded",
  async (family) => {
    localStorage.clear();
    const body = progress({
      files:
        family === "cis"
          ? []
          : [{ name: "statement.pdf", state: "waiting", family }],
      cis:
        family === "cis"
          ? { files: [{ name: "cis.pdf", state: "waiting" }], receivedAt: null }
          : null,
    });
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => body,
    }));
    render(
      <JourneyVideoProvider caseId={`single-${family}`}>
        <ParseProgressList token="tok" presentation="documents" showAddMore />
      </JourneyVideoProvider>,
    );
    await screen.findByRole("heading", { name: "Your documents" });
    if (family !== "bank")
      fireEvent.click(
        screen.getByRole("button", {
          name: `Toggle ${family === "cis" ? "CIS statements" : "Credit card statements"}`,
        }),
      );
    const trigger = screen.queryByRole("button", {
      name:
        family === "bank"
          ? "Add another bank account"
          : family === "credit_card"
            ? "Add another credit card"
            : "Add more CIS statements",
    });
    if (trigger) fireEvent.click(trigger);
    const familyTitle =
      family === "cis"
        ? "CIS statements"
        : family === "bank"
          ? "Bank statements"
          : "Credit card statements";
    const section = screen
      .getByRole("button", { name: `Toggle ${familyTitle}` })
      .closest('[data-slot="collapsible-section"]');
    if (!section) throw new Error("Document family is missing");
    const input = section.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    pick(input, [pdf("extra.pdf")]);
    const fieldset = input.closest("fieldset");
    if (!fieldset) throw new Error("Upload fieldset is missing");
    const upload = within(fieldset);
    fireEvent.click(
      upload.getByRole("checkbox", { name: /i agree to quibo/i }),
    );
    fireEvent.click(upload.getByRole("button", { name: /^send/i }));
    await waitFor(() => expect(navigation.refresh).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([url]) => url === "/api/upload/parse-status",
        ).length,
      ).toBeGreaterThan(1),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/journey-video"),
    ).toBe(false);
  },
);

it.each(["bank", "credit_card"])(
  "preserves a replacement draft when the last %s statement disappears",
  async (family) => {
    let current = progress({
      files: [{ name: "old.pdf", state: "waiting", family }],
    });
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => current,
    }));
    render(
      <ParseProgressList
        token="tok"
        presentation="documents"
        showAddMore
        nextHref="/questions"
      />,
    );
    await screen.findByRole("heading", { name: "Your documents" });
    const title =
      family === "bank" ? "Bank statements" : "Credit card statements";
    const toggle = screen.getByRole("button", { name: `Toggle ${title}` });
    if (toggle.getAttribute("aria-expanded") !== "true")
      fireEvent.click(toggle);
    fireEvent.click(
      screen.getByRole("button", {
        name:
          family === "bank"
            ? "Add another bank account"
            : "Add another credit card",
      }),
    );
    const section = toggle.closest('[data-slot="collapsible-section"]');
    if (!section) throw new Error("Missing family");
    const input = section.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    pick(input, [pdf("replacement.pdf")]);
    const consent = within(section as HTMLElement).getByRole("checkbox", {
      name: /i agree to quibo/i,
    }) as HTMLInputElement;
    fireEvent.click(consent);
    current = progress({ files: [], total: 0 });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue to Questions" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.queryByText("old.pdf")).toBeNull());
    expect(screen.getByText("replacement.pdf")).toBeTruthy();
    expect(consent.getAttribute("aria-checked")).toBe("true");
  },
);

it.each(["bank", "cis"])(
  "opens the walkthrough after %s completes the required pair",
  async (family) => {
    localStorage.clear();
    let sent = false;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/journey-video")
        return {
          ok: true,
          json: async () => ({ url: "https://youtu.be/4TYv2PhG89A" }),
        };
      if (url !== "/api/upload/parse-status") {
        sent = true;
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return {
        ok: true,
        json: async () =>
          progress({
            files:
              family === "bank" && !sent
                ? []
                : [{ name: "bank.pdf", state: "waiting", family: "bank" }],
            cis:
              family === "cis" && !sent
                ? null
                : {
                    files: [{ name: "cis.pdf", state: "waiting" }],
                    receivedAt: null,
                  },
          }),
      };
    });
    render(
      <JourneyVideoProvider caseId={`pair-${family}`}>
        <ParseProgressList token="tok" presentation="documents" showAddMore />
      </JourneyVideoProvider>,
    );
    await screen.findByRole("heading", { name: "Your documents" });
    expect(screen.queryByRole("dialog")).toBeNull();
    const toggle = screen.getByRole("button", {
      name: `Toggle ${family === "bank" ? "Bank statements" : "CIS statements"}`,
    });
    if (toggle.getAttribute("aria-expanded") !== "true")
      fireEvent.click(toggle);
    const section = toggle.closest('[data-slot="collapsible-section"]');
    if (!section) throw new Error("Missing family");
    const input = section.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    pick(input, [pdf("new.pdf")]);
    const upload = within(section as HTMLElement);
    fireEvent.click(
      upload.getByRole("checkbox", { name: /i agree to quibo/i }),
    );
    fireEvent.click(upload.getByRole("button", { name: /^send/i }));
    await screen.findByTitle("Quibo video walkthrough");
    expect(screen.getByRole("dialog")).toBeTruthy();
  },
);

it("automatically retries every family even while collapsed, without blocking another file", async () => {
  const body = progress({
    files: [
      {
        name: "bank.pdf",
        family: "bank",
        state: "waiting",
        automaticRetryRef: "bank-ref",
        removeRef: "bank-ref",
      },
      {
        name: "card.pdf",
        family: "credit_card",
        state: "waiting",
        automaticRetryRef: "card-ref",
        removeRef: "card-ref",
      },
    ],
    cis: {
      files: [
        { name: "cis.pdf", state: "waiting", automaticRetryRef: "cis-ref" },
      ],
      receivedAt: null,
      uploads: [
        {
          receivedAt: null,
          files: [
            {
              name: "cis.pdf",
              state: "waiting",
              automaticRetryRef: "cis-ref",
              removeRef: "cis-ref",
            },
          ],
        },
      ],
    },
  });
  fetchMock.mockImplementation(async (url) =>
    url === "/api/upload/parse-status"
      ? { ok: true, json: async () => body }
      : new Promise(() => {}),
  );
  render(<ParseProgressList token="tok" presentation="documents" />);
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.filter(
        ([url]) => url === "/api/upload/document-files/reupload",
      ),
    ).toHaveLength(3),
  );
  const refs = fetchMock.mock.calls
    .filter(([url]) => url === "/api/upload/document-files/reupload")
    .map(([, options]) => JSON.parse(options.body).fileRef);
  expect(new Set(refs)).toEqual(new Set(["bank-ref", "card-ref", "cis-ref"]));
  const toggle = screen.getByRole("button", { name: "Toggle Bank statements" });
  if (toggle.getAttribute("aria-expanded") === "false")
    await userEvent.click(toggle);
  expect(await screen.findByText("Retrying…")).toBeTruthy();
  expect(screen.queryByText(/couldn’t upload/)).toBeNull();
});
it("shows a file-specific picker when automatic recovery cannot complete", async () => {
  const body = progress({
    files: [
      {
        name: "bank.pdf",
        family: "bank",
        state: "waiting",
        automaticRetryRef: "bank-ref",
        removeRef: "bank-ref",
      },
    ],
  });
  fetchMock.mockImplementation(async (url) =>
    url === "/api/upload/parse-status"
      ? { ok: true, json: async () => body }
      : { ok: false },
  );
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      familiesDefaultOpen={true}
    />,
  );
  expect(
    await screen.findByText(
      "We received bank.pdf, but could not finish checking it. Please upload it again.",
    ),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Upload bank.pdf again" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Retry reading" })).toBeNull();
});

it("shows the AI processing reason beside a failed bank statement picker", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () =>
      progress({
        files: [
          {
            name: "bank.pdf",
            family: "bank",
            state: "unreadable",
            reason: "ai_response",
            removeRef: "bank-ref",
          },
        ],
      }),
  });
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      familiesDefaultOpen={true}
    />,
  );
  expect(
    await screen.findByText(
      /We received bank.pdf, but could not finish checking it/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /Our automated reading returned a response we could not use/,
    ),
  ).toBeTruthy();
});

it("explains that non-GBP statements cannot be processed as pounds", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () =>
      progress({
        files: [
          {
            name: "bank.pdf",
            family: "bank",
            state: "unreadable",
            reason: "unsupported_currency",
            removeRef: "bank-ref",
          },
        ],
      }),
  });
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      familiesDefaultOpen={true}
    />,
  );
  expect(
    await screen.findByText(
      /Quibo can only process statements in pounds sterling\. Please upload a GBP-only statement\./,
    ),
  ).toBeTruthy();
});

it("explains the amount-free row without blaming the upload", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () =>
      progress({
        files: [
          {
            name: "bank.pdf",
            family: "bank",
            state: "unreadable",
            reason: "payment_amount_missing",
            removeRef: "bank-ref",
          },
        ],
      }),
  });
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      familiesDefaultOpen={true}
    />,
  );
  expect(
    await screen.findByText(
      /Our AI treated a row without a payment amount as a transaction/,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/couldn.t upload bank.pdf/)).toBeNull();
});

it("keeps a selected manual replacement when a sibling swap reorders the files", async () => {
  const a = {
    name: "a.pdf",
    family: "bank",
    state: "unreadable",
    removeRef: "remove-a",
    reuploadRef: "a",
  };
  const b = {
    name: "b.pdf",
    family: "bank",
    state: "unreadable",
    removeRef: "remove-b",
    reuploadRef: "b",
  };
  let body = progress({ files: [a, b] });
  let replacements = 0;
  fetchMock.mockImplementation(async (url) => {
    if (url === "/api/upload/parse-status")
      return { ok: true, json: async () => structuredClone(body) };
    replacements++;
    if (replacements === 1)
      return { ok: false, status: 409, json: async () => ({ pending: true }) };
    body = progress({ files: [b, { ...a, state: "read" }] });
    return { ok: true };
  });
  render(
    <ParseProgressList
      token="tok"
      presentation="documents"
      familiesDefaultOpen={true}
    />,
  );
  const input = await screen.findByLabelText("Choose a replacement for a.pdf");
  fireEvent.change(input, { target: { files: [pdf("new.pdf")] } });
  await waitFor(() => expect(replacements).toBe(1));
  body = progress({ files: [b, a] });
  fireEvent.click(screen.getByRole("button", { name: "Check again: a.pdf" }));
  await waitFor(() => expect(replacements).toBe(2), { timeout: 6000 });
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Upload a.pdf again" }),
    ).toBeNull(),
  );
}, 10000);

it.each([
  ["reading", "source_pending", "Checking statement against source"],
  ["read", "running_balances", "Running balances verified"],
] as const)(
  "shows automatic source mode %s without retrying the PDF",
  async (state, validationMode, label) => {
    answer(
      progress({
        files: [{ name: "Synthetic.pdf", state, validationMode }],
        read: state === "read" ? 1 : 0,
      }),
    );
    render(
      <ParseProgressList
        familiesDefaultOpen={true}
        presentation="documents"
        token="tok"
      />,
    );
    await waitFor(() => expect(screen.getByText(label)).toBeDefined());
    if (state === "reading")
      expect(
        screen.getByText("Checking statements against source"),
      ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /approve|retry|replace/i }),
    ).toBeNull();
  },
);
