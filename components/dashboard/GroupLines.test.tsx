// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { formatPence, sumPence } from "@/lib/statement-parse/money";
import { GroupLines } from "./GroupLines";
import { StatementOpenerProvider } from "./StatementOpener";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(() => {
  cleanup();
  // `fetch` and `open` are stubbed per test below; leaving one in place would let
  // an earlier test's response answer a later test's click.
  vi.unstubAllGlobals();
});

// NOTE: `Pence` is a plain `number` alias (lib/statement-parse/money.ts:27), NOT a
// branded type — so amounts are plain numeric literals here. Do not add `as Pence`
// casts; they are no-ops and every existing fixture in this repo omits them.

/** Seven payments summing EXACTLY to totalPence — the figure the customer accepts. */
const screwfix: MerchantGroup = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX DIRECT 1234",
  lines: [
    {
      date: "2025-04-12",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 4_250,
    },
    {
      date: "2025-05-03",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 11_900,
    },
    {
      date: "2025-06-21",
      description: "SCREWFIX DIRECT 5678",
      moneyOutPence: 7_015,
    },
    {
      date: "2025-08-09",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 2_399,
    },
    {
      date: "2025-10-30",
      description: "SCREWFIX DIRECT 9012",
      moneyOutPence: 6_640,
    },
    {
      date: "2026-01-14",
      description: "SCREWFIX DIRECT 1234",
      moneyOutPence: 5_500,
    },
    {
      date: "2026-03-02",
      description: "SCREWFIX DIRECT 3456",
      moneyOutPence: 3_496,
    },
  ],
  totalPence: 41_200,
};

describe("GroupLines", () => {
  it("shows every payment in the group once opened, truncating nothing", () => {
    const { container } = render(
      <GroupLines group={screwfix} category="materials" />,
    );

    fireEvent.click(screen.getByText(/7 payments/i));

    const rows = container.querySelectorAll('[data-slot="group-line"]');
    expect(rows.length).toBe(screwfix.lines.length);
  });

  it("shows each payment's own date and amount", () => {
    render(<GroupLines group={screwfix} category="materials" />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getByText("2025-04-12")).toBeTruthy();
    expect(screen.getByText("£42.50")).toBeTruthy();
    expect(screen.getByText("2026-03-02")).toBeTruthy();
    expect(screen.getByText("£34.96")).toBeTruthy();
  });

  // THE ASSERTION THAT MAKES THIS A CHECK RATHER THAN A DECORATION: the payments
  // on screen must account for the whole figure the customer is being asked to
  // accept, in the SAME order as the underlying lines. This compares rendered
  // text to rendered text (both sides go through `formatPence`) instead of
  // parsing pence back out of the DOM — `formatPence`'s own doc says
  // "Presentation only — never parse this back": round-tripping would silently
  // discard a sign, and would fail MISLEADINGLY, pointing at GroupLines, if the
  // formatter's output ever changed shape. The companion fixture-level test
  // below is what actually proves the underlying lines sum to the total; this
  // one only proves the rendered rows match the lines.
  it("shows payments that account for the group total exactly", () => {
    const { container } = render(
      <GroupLines group={screwfix} category="materials" />,
    );

    fireEvent.click(screen.getByText(/7 payments/i));

    const amountTexts = [
      ...container.querySelectorAll('[data-slot="group-line-amount"]'),
    ].map((row) => row.textContent);
    expect(amountTexts).toEqual(
      screwfix.lines.map((line) => formatPence(line.moneyOutPence)),
    );
  });

  // The other half of the total claim: proves the screwfix fixture's OWN lines
  // genuinely sum to its own totalPence, using the same exact-pence arithmetic
  // production code uses (never floats — see money.ts's module doc). Without
  // this, the test above could pass on a fixture where lines and totalPence
  // had simply drifted apart from each other.
  it("screwfix fixture: the lines sum to exactly the fixture's totalPence", () => {
    expect(sumPence(screwfix.lines.map((line) => line.moneyOutPence))).toBe(
      screwfix.totalPence,
    );
  });

  it("says 'payment' rather than 'payments' for a single-line group", () => {
    const one: MerchantGroup = {
      merchantKey: "toolstation",
      exampleDescription: "TOOLSTATION 77",
      lines: [
        {
          date: "2025-07-01",
          description: "TOOLSTATION 77",
          moneyOutPence: 1_999,
        },
      ],
      totalPence: 1_999,
    };
    render(<GroupLines group={one} category="tools_and_equipment" />);
    expect(screen.getByText(/1 payment$/i)).toBeTruthy();
  });

  // An empty disclosure is a control that reveals nothing. Production groups
  // always have lines, so this is the fixture/bug case.
  it("renders nothing when the group has no lines", () => {
    const empty: MerchantGroup = {
      merchantKey: "empty",
      exampleDescription: "EMPTY",
      lines: [],
      totalPence: 0,
    };
    const { container } = render(
      <GroupLines group={empty} category="materials" />,
    );
    expect(container.querySelector('[data-slot="group-lines"]')).toBe(null);
  });

  // The empty-group test above only ever checks this selector is ABSENT — a
  // negative control alone can't tell "the attribute is correctly withheld"
  // apart from "the attribute never reaches the DOM at all". This is the
  // positive half: a real group must actually carry it.
  it("marks a real group's disclosure with data-slot=group-lines", () => {
    const { container } = render(
      <GroupLines group={screwfix} category="materials" />,
    );
    expect(container.querySelector('[data-slot="group-lines"]')).not.toBe(null);
  });

  // Two payments can share both a date AND an amount — a merchant legitimately
  // billing twice in a day — so the row key includes the array index
  // specifically to keep them from collapsing into one row.
  it("renders two rows for two payments sharing the same date and amount", () => {
    const duplicate: MerchantGroup = {
      merchantKey: "duplicate",
      exampleDescription: "DUPLICATE MERCHANT",
      lines: [
        {
          date: "2025-09-01",
          description: "DUPLICATE MERCHANT",
          moneyOutPence: 1_000,
        },
        {
          date: "2025-09-01",
          description: "DUPLICATE MERCHANT",
          moneyOutPence: 1_000,
        },
      ],
      totalPence: 2_000,
    };
    const { container } = render(
      <GroupLines group={duplicate} category="materials" />,
    );

    fireEvent.click(screen.getByText(/2 payments/i));

    expect(container.querySelectorAll('[data-slot="group-line"]').length).toBe(
      2,
    );
  });

  // AARON'S CONDITION, and the reason `category` is a required prop rather than
  // an optional one: the customer must be able to see how EACH payment was
  // classified before authorising the total, not just the total itself.
  it("shows the classification on every payment line", () => {
    render(<GroupLines group={screwfix} category="materials" />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getAllByText("Materials").length).toBe(screwfix.lines.length);
  });

  // `place_unknown` and `cash_withdrawal` have no category yet — that is exactly
  // what those questions ask. Rendering nothing would read as "classified as
  // blank", which is a different and wrong claim.
  it("says so when the category is not yet decided", () => {
    render(<GroupLines group={screwfix} category={null} />);

    fireEvent.click(screen.getByText(/7 payments/i));

    expect(screen.getAllByText("Not yet classified").length).toBe(
      screwfix.lines.length,
    );
  });

  /**
   * The "Statement" link — the document behind a figure, not just the figure.
   *
   * Mounted through the REAL `StatementOpenerProvider` rather than a hand-rolled
   * context, so these tests also pin that the provider decides link visibility from
   * `batchId` alone. `fetch` is stubbed per test: what is under test here is the
   * component's decision to offer a link, not the route.
   */
  describe("the statement link", () => {
    /** The same group, with each payment stamped with the file it came from. */
    const withSources: MerchantGroup = {
      ...screwfix,
      lines: screwfix.lines.map((line, i) => ({
        ...line,
        // Alternating 0 and 1: index 0 is the first file of the batch and so the
        // commonest value, and it is FALSY — a `!index` guard anywhere in this
        // path would hide the link on most single-file uploads.
        sourceFileIndex: i % 2,
      })),
    };

    it("offers one per payment when the page provided an opener", () => {
      render(
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: "lead-1" }}
          batchId="batch-1"
        >
          <GroupLines group={withSources} category="materials" />
        </StatementOpenerProvider>,
      );

      fireEvent.click(screen.getByText(/7 payments/i));

      expect(screen.getAllByRole("button", { name: "Statement" }).length).toBe(
        withSources.lines.length,
      );
    });

    // The falsy-zero case on its own, because it is the one that would regress
    // silently: every other index is truthy, so a `!fileIndex` guard would pass
    // every test written with a two-file fixture and drop the link for the
    // single-file upload almost every subbie actually sends.
    it("offers one for file index 0", () => {
      const single: MerchantGroup = {
        ...screwfix,
        lines: [{ ...screwfix.lines[0], sourceFileIndex: 0 }],
        totalPence: screwfix.lines[0].moneyOutPence,
      };

      render(
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: "lead-1" }}
          batchId="batch-1"
        >
          <GroupLines group={single} category="materials" />
        </StatementOpenerProvider>,
      );

      fireEvent.click(screen.getByText(/1 payment/i));

      expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
    });

    // No batch means no document to address. Rendering a link that always fails
    // would be worse than rendering none: the subbie would read it as their
    // statement having gone missing.
    it("offers none when there is no batch to address", () => {
      render(
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: "lead-1" }}
          batchId={null}
        >
          <GroupLines group={withSources} category="materials" />
        </StatementOpenerProvider>,
      );

      fireEvent.click(screen.getByText(/7 payments/i));

      expect(screen.queryByRole("button", { name: "Statement" })).toBeNull();
    });

    // A batch parsed before this shipped carries no source file on its lines.
    it("offers none for a payment with no known source file", () => {
      render(
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: "lead-1" }}
          batchId="batch-1"
        >
          <GroupLines group={screwfix} category="materials" />
        </StatementOpenerProvider>,
      );

      fireEvent.click(screen.getByText(/7 payments/i));

      expect(screen.queryByRole("button", { name: "Statement" })).toBeNull();
    });

    // Mounted with no provider at all — every existing call site until this
    // shipped, and the state the rest of this file's tests render in.
    it("offers none outside a provider", () => {
      render(<GroupLines group={withSources} category="materials" />);

      fireEvent.click(screen.getByText(/7 payments/i));

      expect(screen.queryByRole("button", { name: "Statement" })).toBeNull();
    });

    it("addresses the document by batch id and file index, never by path", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, url: "https://example.test/signed" }),
      });
      vi.stubGlobal("fetch", fetchMock);
      const tab = {
        opener: null,
        location: { replace: vi.fn() },
        close: vi.fn(),
      };
      const open = vi.fn(() => tab);
      vi.stubGlobal("open", open);

      render(
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: "lead-1" }}
          batchId="batch-1"
        >
          <GroupLines group={withSources} category="materials" />
        </StatementOpenerProvider>,
      );
      fireEvent.click(screen.getByText(/7 payments/i));
      fireEvent.click(screen.getAllByRole("button", { name: "Statement" })[1]);
      await waitFor(() =>
        expect(tab.location.replace).toHaveBeenCalledWith(
          "https://example.test/signed",
        ),
      );
      expect(open).toHaveBeenCalledWith("about:blank", "_blank");

      // THE CUSTOMER ROUTE, and a body carrying no storage path. That route
      // refuses a client-supplied path outright, so a path here would be both
      // rejected and a storage reference on a customer's screen.
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/dashboard/documents/file-url");
      expect(JSON.parse(String((init as RequestInit).body))).toEqual({
        // ⚠️ THE SHARED OWNERSHIP DISCRIMINANT since 22 Sep 2026, not a bare
        // lead id: the same proof the answers, dispositions and authorise
        // routes take, so the token journey can open a document too.
        ownership: { kind: "session", leadId: "lead-1" },
        groupId: "batch-1",
        kind: "statement",
        index: 1,
      });
      expect(String((init as RequestInit).body)).not.toContain("path");
    });

    it("opens an Owner Drawings debit from its older bank batch after a card upload", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ url: "https://example.test/signed" }),
      });
      vi.stubGlobal("fetch", fetchMock);
      vi.stubGlobal(
        "open",
        vi.fn(() => ({
          opener: null,
          location: { replace: vi.fn() },
          close: vi.fn(),
        })),
      );
      const drawings: MerchantGroup = {
        merchantKey: "owner drawings",
        exampleDescription: "OWNER DRAWINGS",
        totalPence: 50_000,
        lines: [
          {
            date: "2025-08-01",
            description: "OWNER DRAWINGS",
            moneyOutPence: 50_000,
            sourceFileIndex: 0,
            sourceBatchId: "bank-batch",
          },
        ],
      };
      render(
        <StatementOpenerProvider
          ownership={{ kind: "token", token: "tok" }}
          batchId="newer-card-batch"
          fileNames={["card.pdf"]}
          sourceBatches={[
            { batchId: "newer-card-batch", fileNames: ["card.pdf"] },
            { batchId: "bank-batch", fileNames: ["bank.pdf"] },
          ]}
        >
          <GroupLines group={drawings} category={null} />
        </StatementOpenerProvider>,
      );
      fireEvent.click(screen.getByText("See the 1 payment"));
      fireEvent.click(screen.getByRole("button", { name: "Open bank.pdf" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject(
        {
          groupId: "bank-batch",
          index: 0,
        },
      );
    });

    // The failure is shown ON the payment that failed, not as a page banner:
    // nothing the subbie was doing has been lost, and they are mid-way through
    // answering questions about their return.
    it("says so on the line when the document cannot be opened", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
          json: async () => ({ ok: false, error: "unavailable" }),
        }),
      );
      const tab = {
        opener: null,
        location: { replace: vi.fn() },
        close: vi.fn(),
      };
      const open = vi.fn(() => tab);
      vi.stubGlobal("open", open);

      render(
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: "lead-1" }}
          batchId="batch-1"
        >
          <GroupLines group={withSources} category="materials" />
        </StatementOpenerProvider>,
      );
      fireEvent.click(screen.getByText(/7 payments/i));
      fireEvent.click(screen.getAllByRole("button", { name: "Statement" })[0]);

      expect(await screen.findByText(/file is no longer there/i)).toBeTruthy();
      expect(open).toHaveBeenCalledWith("about:blank", "_blank");
      expect(tab.close).toHaveBeenCalledOnce();
      expect(tab.location.replace).not.toHaveBeenCalled();
    });
  });
});

/**
 * NAMING THE DOCUMENT, 22 Sep 2026.
 *
 * "Statement" told a subbie with four accounts nothing about which one a
 * payment came off, which is exactly what the control exists to answer. The
 * name comes from the page, so the fallback matters as much as the name.
 */
describe("GroupLines — which document a payment came from", () => {
  const withSource = {
    merchantKey: "screwfix",
    exampleDescription: "SCREWFIX 402",
    totalPence: 4820,
    lines: [
      {
        date: "2025-04-12",
        description: "SCREWFIX 402",
        moneyOutPence: 4820,
        sourceFileIndex: 1,
      },
    ],
  };

  it("names the document when the page supplied one", () => {
    render(
      <StatementOpenerProvider
        ownership={{ kind: "session", leadId: "lead-1" }}
        batchId="batch-1"
        fileNames={["jan.pdf", "current-account-april.pdf"]}
      >
        <GroupLines group={withSource} category="materials" />
      </StatementOpenerProvider>,
    );
    fireEvent.click(screen.getByText(/1 payment/i));

    // Index 1, so the SECOND name: an off-by-one here would label a payment
    // with a document it did not come from.
    expect(
      screen.getByRole("button", { name: "Open current-account-april.pdf" })
        .textContent,
    ).toBe("current-account-april.pdf");
  });

  it("falls back to the old word when the page supplied no names", () => {
    // A page that has not been taught to pass them renders exactly what it
    // rendered before, rather than a nameless control.
    render(
      <StatementOpenerProvider
        ownership={{ kind: "session", leadId: "lead-1" }}
        batchId="batch-1"
      >
        <GroupLines group={withSource} category="materials" />
      </StatementOpenerProvider>,
    );
    fireEvent.click(screen.getByText(/1 payment/i));

    expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
  });

  it("falls back rather than naming the wrong document when the list is short", () => {
    // ⛔ A NAMES LIST OUT OF STEP WITH THE BATCH MUST NOT GUESS. Index 1
    // against a one-name list is the shape that would otherwise wrap round or
    // print "undefined" beside a real payment.
    render(
      <StatementOpenerProvider
        ownership={{ kind: "session", leadId: "lead-1" }}
        batchId="batch-1"
        fileNames={["jan.pdf"]}
      >
        <GroupLines group={withSource} category="materials" />
      </StatementOpenerProvider>,
    );
    fireEvent.click(screen.getByText(/1 payment/i));

    expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
  });
});
