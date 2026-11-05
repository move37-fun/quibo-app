# Bank statement PDF export help

## Intent

Help subcontractors find their bank's instructions for downloading PDF statements while they are uploading documents. The Documents step is shared by private-link and signed-in journeys, so both should receive the same help.

## Goals and boundaries

- Put a clearly worded help button inside the Bank statements family of the Documents step, beside its upload controls. It opens an accessible dialog listing the 22 requested banks by name.
- Each bank name links directly to the official resource below in a new tab. External navigation must not disclose a private upload token in the referrer. Closing the dialog returns the user to their upload.
- Keep the links in one local data list so they can be reviewed and updated. The popup provides links; it does not reproduce bank instructions or handle statement files.
- Preserve existing upload, account, consent, and progress behavior. Do not show this help for credit card or CIS uploads alone.

## Approaches

1. **Chosen: place one button beside bank statement upload.** Help appears at the moment it is needed. Use the shared Documents presentation so both journey routes receive it.
2. Put one button in the Documents page header. It stays visible before an upload area opens, but sits farther from the bank statement task.
3. Repeat a button for each account uploader. It is close to each picker but adds redundant controls when several accounts are shown.

The live Documents step renders its bank upload family in `ParseProgressList`, including the empty and existing-account states. Place one help trigger there, so it does not repeat for every account. Use the project's existing dialog and button components. Links use `target="_blank"` and `rel="noopener noreferrer"` to keep the private-link URL out of the destination's referrer. The dialog should be scrollable on mobile, keyboard operable, and plainly say that bank instructions open in a new tab.

## Official resources

| Bank | URL | Scope note |
| --- | --- | --- |
| Bank of Scotland | https://www.bankofscotland.co.uk/helpcentre/everyday-banking/statements/download-or-order-statement.html | |
| Barclays | https://www.barclays.co.uk/help/accounts/statements-balances/print-online-statements/ | |
| First Direct | https://www.firstdirect.com/help/bank-accounts/statements-and-balances/ | |
| Halifax | https://www.halifax.co.uk/helpcentre/everyday-banking/statements/download-statements.html | |
| Handelsbanken | https://www.handelsbanken.co.uk/tron/gbpu/info/contents/v1/document/52-101106 | Corporate Online Banking guide |
| HSBC | https://www.hsbc.co.uk/help/banking-made-easy/online-statements/ | |
| iFAST Global Bank | https://www.ifastgb.com/en/service/e-statement | |
| Kroo Bank | https://help.kroo.com/hc/en-gb/articles/9284162289169-Do-you-provide-bank-statements | |
| Lloyds | https://www.lloydsbank.com/help-guidance/everyday-banking/statements/download-statements.html | |
| Metro Bank | https://www.metrobankonline.co.uk/globalassets/documents/customer_documents/general/how-to-guide_digital-banking.pdf | Official PDF guide |
| Monzo | https://monzo.com/help/account-and-profile/bank-statement-how-to | |
| Nationwide | https://www.nationwide.co.uk/help/online-banking-help/account-balance-statement-online | |
| NatWest | https://www.natwest.com/support-centre/view-or-change-your-details/view-statements.html | |
| Revolut | https://help.revolut.com/en-GB/help/profile-and-plan/managing-my-account/account-statement-per-chosen-currency/ | |
| Royal Bank of Scotland | https://www.rbs.co.uk/support-centre/view-or-change-your-details/view-statements/how-can-i-get-a-copy-of-my-statement.html | |
| Skrill | https://www.skrill.com/en-us/support/question/73/how-can-i-download-my-transactions-history/ | US support page; PDF transaction history |
| Standard Chartered | https://www.sc.com/je/sc-mobile-services/ | Jersey banking help |
| Starling Bank | https://help.starlingbank.com/business/topics/account-support/how-do-i-receive-my-statements/ | Business account help |
| The Co-operative Bank | https://www.co-operativebank.co.uk/help-and-support/statements/paperless-statements/ | |
| Ulster Bank | https://www.ulsterbank.co.uk/support-centre/view-or-change-your-details/view-statements/how-can-i-get-a-copy-of-my-statement.html | |
| Virgin Money | https://uk.virginmoney.com/current-accounts/questions-and-answers/app-and-internet-banking/ | |
| Wise | https://wise.com/help/articles/2736049/how-do-i-download-a-statement | |

## Verification

Check the button and dialog in both token and signed-in Documents presentations, including keyboard use and mobile layout. Verify all 22 links are present, open in a new tab, and use `noreferrer`. Run relevant component tests and the project's required checks. Capture desktop and mobile screenshots in the Edge testing profile.
