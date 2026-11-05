"use client";

import { CircleHelp, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

// Keep the reviewed destinations together so a bank can update its instructions
// without changing the Documents upload flow.
const BANK_GUIDES: readonly {
  name: string;
  url: string;
  scope?: string;
}[] = [
  {
    name: "Bank of Scotland",
    url: "https://www.bankofscotland.co.uk/helpcentre/everyday-banking/statements/download-or-order-statement.html",
  },
  {
    name: "Barclays",
    url: "https://www.barclays.co.uk/help/accounts/statements-balances/print-online-statements/",
  },
  {
    name: "First Direct",
    url: "https://www.firstdirect.com/help/bank-accounts/statements-and-balances/",
  },
  {
    name: "Halifax",
    url: "https://www.halifax.co.uk/helpcentre/everyday-banking/statements/download-statements.html",
  },
  {
    name: "Handelsbanken",
    url: "https://www.handelsbanken.co.uk/tron/gbpu/info/contents/v1/document/52-101106",
    scope: "Corporate Online Banking guide",
  },
  {
    name: "HSBC",
    url: "https://www.hsbc.co.uk/help/banking-made-easy/online-statements/",
  },
  {
    name: "iFAST Global Bank",
    url: "https://www.ifastgb.com/en/service/e-statement",
  },
  {
    name: "Kroo Bank",
    url: "https://help.kroo.com/hc/en-gb/articles/9284162289169-Do-you-provide-bank-statements",
  },
  {
    name: "Lloyds",
    url: "https://www.lloydsbank.com/help-guidance/everyday-banking/statements/download-statements.html",
  },
  {
    name: "Metro Bank",
    url: "https://www.metrobankonline.co.uk/globalassets/documents/customer_documents/general/how-to-guide_digital-banking.pdf",
    scope: "Official PDF guide",
  },
  {
    name: "Monzo",
    url: "https://monzo.com/help/account-and-profile/bank-statement-how-to",
  },
  {
    name: "Nationwide",
    url: "https://www.nationwide.co.uk/help/online-banking-help/account-balance-statement-online",
  },
  {
    name: "NatWest",
    url: "https://www.natwest.com/support-centre/view-or-change-your-details/view-statements.html",
  },
  {
    name: "Revolut",
    url: "https://help.revolut.com/en-GB/help/profile-and-plan/managing-my-account/account-statement-per-chosen-currency/",
  },
  {
    name: "Royal Bank of Scotland",
    url: "https://www.rbs.co.uk/support-centre/view-or-change-your-details/view-statements/how-can-i-get-a-copy-of-my-statement.html",
  },
  {
    name: "Skrill",
    url: "https://www.skrill.com/en-us/support/question/73/how-can-i-download-my-transactions-history/",
    scope: "PDF transaction history, US help",
  },
  {
    name: "Standard Chartered",
    url: "https://www.sc.com/je/sc-mobile-services/",
    scope: "Jersey banking help",
  },
  {
    name: "Starling Bank",
    url: "https://help.starlingbank.com/business/topics/account-support/how-do-i-receive-my-statements/",
    scope: "Business account help",
  },
  {
    name: "The Co-operative Bank",
    url: "https://www.co-operativebank.co.uk/help-and-support/statements/paperless-statements/",
  },
  {
    name: "Ulster Bank",
    url: "https://www.ulsterbank.co.uk/support-centre/view-or-change-your-details/view-statements/how-can-i-get-a-copy-of-my-statement.html",
  },
  {
    name: "Virgin Money",
    url: "https://uk.virginmoney.com/current-accounts/questions-and-answers/app-and-internet-banking/",
  },
  {
    name: "Wise",
    url: "https://wise.com/help/articles/2736049/how-do-i-download-a-statement",
  },
];

/** Show bank-specific PDF export help without leaving the Documents step. */
export function BankStatementExportHelp(): React.JSX.Element {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button type="button" variant="subtle-link" size="sm" />}
        className="h-auto w-fit max-w-full min-w-0 whitespace-normal p-0 text-left text-sm"
      >
        <CircleHelp aria-hidden className="size-4" />
        How do I download my bank statements?
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Download your bank statements</DialogTitle>
          <DialogDescription>
            Choose your bank for instructions on downloading PDF statements. The
            bank’s help page opens in a new tab.
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {BANK_GUIDES.map(({ name, url, scope }) => (
            <li key={name}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground hover:text-primary focus-visible:ring-ring/50 flex min-h-10 items-center gap-2 rounded-md px-2 py-2 text-sm underline underline-offset-4 outline-none focus-visible:ring-3"
              >
                <span className="min-w-0 flex-1">
                  {name}
                  {scope ? (
                    <span className="text-muted-foreground font-normal no-underline">
                      {" "}
                      ({scope})
                    </span>
                  ) : null}
                </span>
                <ExternalLink
                  aria-hidden
                  className="text-muted-foreground size-3.5 shrink-0"
                />
              </a>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
