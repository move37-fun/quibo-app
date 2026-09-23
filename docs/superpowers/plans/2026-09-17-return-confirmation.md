# Return confirmation implementation plan

## Goal

Finish Beat D of the approved document-review redesign: make the confirmation
screen category-first, give excluded payments equal prominence and a correction
path, expose the filtered editable ledger behind each total, and keep car capital
allowances visibly separate from box 20 expenses.

## Tasks

- [x] Add focused component tests for category aggregation, filtered ledger
      drill-down, excluded totals and reasons, correction navigation, and the
      separate capital-allowance total.
- [x] Carry the case ledger and its ownership proof into both confirmation
      doors (signed-in dashboard and token journey).
- [x] Replace merchant-first confirmation rows with category summaries whose
      totals expand into the filtered transaction ledger.
- [x] Promote "Not claimed" to a total-and-count summary, show its reasons and
      filtered lines, and link back to the editable review surface.
- [x] Render allowed car capital allowances in their own section, outside total
      expenses, while retaining existing withheld explanations.
- [x] Run focused tests, the full suite, typecheck, lint, repository policy
      checks, a production build, and browser coverage for the affected journey.
- [x] Review the final diff, commit, push, and open a stacked pull request.

