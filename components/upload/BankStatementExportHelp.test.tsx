// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import "../../test/dom-stubs";
import { BankStatementExportHelp } from "./BankStatementExportHelp";

afterEach(cleanup);

const articles = [
  [
    "Bank of Scotland",
    "https://www.bankofscotland.co.uk/helpcentre/everyday-banking/statements/download-or-order-statement.html",
  ],
  [
    "Barclays",
    "https://www.barclays.co.uk/help/accounts/statements-balances/print-online-statements/",
  ],
  [
    "First Direct",
    "https://www.firstdirect.com/help/bank-accounts/statements-and-balances/",
  ],
  [
    "Halifax",
    "https://www.halifax.co.uk/helpcentre/everyday-banking/statements/download-statements.html",
  ],
  [
    "Handelsbanken",
    "https://www.handelsbanken.co.uk/tron/gbpu/info/contents/v1/document/52-101106",
  ],
  ["HSBC", "https://www.hsbc.co.uk/help/banking-made-easy/online-statements/"],
  ["iFAST Global Bank", "https://www.ifastgb.com/en/service/e-statement"],
  [
    "Kroo Bank",
    "https://help.kroo.com/hc/en-gb/articles/9284162289169-Do-you-provide-bank-statements",
  ],
  [
    "Lloyds",
    "https://www.lloydsbank.com/help-guidance/everyday-banking/statements/download-statements.html",
  ],
  [
    "Metro Bank",
    "https://www.metrobankonline.co.uk/globalassets/documents/customer_documents/general/how-to-guide_digital-banking.pdf",
  ],
  ["Monzo", "https://monzo.com/help/account-and-profile/bank-statement-how-to"],
  [
    "Nationwide",
    "https://www.nationwide.co.uk/help/online-banking-help/account-balance-statement-online",
  ],
  [
    "NatWest",
    "https://www.natwest.com/support-centre/view-or-change-your-details/view-statements.html",
  ],
  [
    "Revolut",
    "https://help.revolut.com/en-GB/help/profile-and-plan/managing-my-account/account-statement-per-chosen-currency/",
  ],
  [
    "Royal Bank of Scotland",
    "https://www.rbs.co.uk/support-centre/view-or-change-your-details/view-statements/how-can-i-get-a-copy-of-my-statement.html",
  ],
  [
    "Skrill",
    "https://www.skrill.com/en-us/support/question/73/how-can-i-download-my-transactions-history/",
  ],
  ["Standard Chartered", "https://www.sc.com/je/sc-mobile-services/"],
  [
    "Starling Bank",
    "https://help.starlingbank.com/business/topics/account-support/how-do-i-receive-my-statements/",
  ],
  [
    "The Co-operative Bank",
    "https://www.co-operativebank.co.uk/help-and-support/statements/paperless-statements/",
  ],
  [
    "Ulster Bank",
    "https://www.ulsterbank.co.uk/support-centre/view-or-change-your-details/view-statements/how-can-i-get-a-copy-of-my-statement.html",
  ],
  [
    "Virgin Money",
    "https://uk.virginmoney.com/current-accounts/questions-and-answers/app-and-internet-banking/",
  ],
  [
    "Wise",
    "https://wise.com/help/articles/2736049/how-do-i-download-a-statement",
  ],
] as const;

it("shows every approved bank guide once in order and opens it without a referrer", async () => {
  const user = userEvent.setup();
  render(<BankStatementExportHelp />);
  await user.click(
    screen.getByRole("button", {
      name: "How do I download my bank statements?",
    }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Download your bank statements",
  });
  const links = within(dialog).getAllByRole("link");
  expect(links).toHaveLength(articles.length);
  expect(links.map((link) => link.textContent?.split(" (")[0])).toEqual(
    articles.map(([bank]) => bank),
  );
  for (const [index, [, url]] of articles.entries()) {
    expect(links[index].getAttribute("href")).toBe(url);
    expect(links[index].getAttribute("target")).toBe("_blank");
    expect(links[index].getAttribute("rel")?.split(" ")).toEqual(
      expect.arrayContaining(["noopener", "noreferrer"]),
    );
  }
  expect(within(dialog).getByText(/opens in a new tab/i)).toBeTruthy();
  expect(
    within(dialog).getByText(/Corporate Online Banking guide/),
  ).toBeTruthy();
  expect(within(dialog).getByText(/Official PDF guide/)).toBeTruthy();
  expect(within(dialog).getByText(/PDF transaction history/)).toBeTruthy();
  expect(within(dialog).getByText(/Jersey banking help/)).toBeTruthy();
});

it("closes with Escape and returns focus to the trigger", async () => {
  const user = userEvent.setup();
  render(<BankStatementExportHelp />);
  const trigger = screen.getByRole("button", {
    name: "How do I download my bank statements?",
  });
  await user.click(trigger);
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});
