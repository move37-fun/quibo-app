# Monthly bank PDFs with balance-forward rows

**SPECIMEN — NOT A REAL CLAIM.**

These are the twelve original bank PDFs supplied after the October 2026 staging failures. Each table starts with `BALANCE BROUGHT FORWARD` and ends with `BALANCE CARRIED FORWARD`; those are balances, not payments. The oracle records every printed payment row and the opening/closing balances, with exact date and pence assertions for each file. The twelve files contain 349 actual transactions.

The source answer key independently confirms the 12 opening and closing balances. The statements span 1 April 2025 to 31 March 2026, so this scenario tests extraction and statement chaining; it does not assert complete 2025/26 fiscal-year coverage through 5 April 2026. Live model results must still be run and reviewed.

Source audit (3 November 2026): all 12 PDFs and 24 pages were independently reviewed. The earlier oracle clipped the first two characters of every merchant narrative; all 349 full printed descriptions and running balances are now retained. Dates, payment direction, amounts, periods, endpoint balances and PDF bytes are unchanged. Expected results come from the printed source, never model output.
