# Case-study screenshot harness

Produces the desktop screenshots used on the Quibo case study in Notion, from the real
app running against the **staging** database with fixture documents.

For Edge, DevTools MCP, reusable admin sessions and mobile captures, see
[Browser testing with Microsoft Edge](../../docs/browser-testing.md).
Run `npm run browser:admin` once to provision the dedicated screenshot admin.

## The one you will usually want

The app changed and the screenshots need refreshing:

```sh
npm run dev                 # separate terminal, from the repo root
npm run shots:capture       # ~3 minutes, no AI spend
```

PNGs land in `~/Downloads/quibo-screenshots/`, one per entry in `shots.mts`, at 1440x900
and 2x pixel density. A subset: `npm run shots:capture -- --only admin` (matches a section
or a shot name).

Then re-upload to Notion. Captions live next to each shot in `shots.mts`, so the image and
its description change in the same edit. **Notion only accepts a caption on a freshly
uploaded image**, so refreshing a screenshot means replacing the block, not editing it.

## When the data itself needs rebuilding

Only needed if the journey's steps or the schema change, or the fixture case is gone.
Costs real Claude API spend and about fifteen minutes.

```sh
npm run shots:cohort                       # 20 synthetic leads
npm run shots:chat                         # synthetic WhatsApp/SMS conversations for admin UI review
npm run shots:chat -- --remove             # remove only those synthetic messages
# mint an upload link for the hero lead (POST /api/cis-documents/link with CIS_OPS_TOKEN)
npm run shots:manifest -- <token>          # record the case for the capture stage
npm run shots:seed -- <token>              # upload fixtures, wait for the AI pipeline
npm run shots:reset -- --all               # start that case over, if needed
npm run shots:cohort -- --remove           # delete the fixture leads entirely
```

Then drive the questions and declaration steps in the browser once, so the return page has
figures on it.

## Why it is built this way

**Two stages, split on cost.** Seeding runs the real pipeline over 36 PDFs. Capture just
walks URLs. Keeping them separate is what makes a refresh cheap.

**It refuses to run outside staging.** `env.mts` allowlists exactly one Supabase project.
Production and any unrecognised project both abort.

**Nothing can message a real person.** Twilio credentials are blanked for seeding, every
fixture address is at `example.com`, and every mobile is in Ofcom's reserved 07700 900xxx
drama range.

**Admin chat fixtures use the existing cohort.** Run `shots:cohort` first if its leads are
missing, then `shots:chat`. This adds 48 synthetic messages across 12 reserved numbers,
including recent and closed reply windows, SMS, a failed delivery and a handled thread.
The command writes database rows only; it does not call a messaging provider. Repeating it
refreshes timestamps without adding duplicates. `shots:chat -- --dry-run` checks the
cohort without writing, and `shots:chat -- --remove` deletes only rows carrying its
dedicated fixture ID prefix. Remove chat fixtures before removing the cohort, since the
message table otherwise retains orphaned rows after a lead is deleted.

**The cast is synthetic for a reason.** Staging holds real colleague records. The admin
tables sort newest first, so twenty freshly dated fixtures fill the visible rows and no real
name reaches a public page. Fixtures are tagged `campaign = "case-study-fixture"` and are
removable. The tag is deliberately NOT in `cohort`: `isBillingEligible` enumerates the
chargeable cohorts, so an invented cohort string makes the return page unbillable.

## Traps worth knowing

- **Upload lanes must be located by their `<fieldset>`.** Positional locators and
  ancestor walks both silently send credit card files into the CIS lane.
- **A lane's `<legend>` changes with state**: "Add a credit card" when empty, "Credit card
  statements (12)" once filled. Match both.
- **Verdict controls are `<label>`-wrapped radios, not buttons.** A `getByRole("button")`
  locator matches nothing and the loop reports success while doing no work.
- **One stalled document shuts the questions gate**, and nothing alerts on it.
  `nudgeStuckDocuments` re-queues via the product's own "Check again" control.
- **`document_parse_attempts` is append-only at the database level.** Documents cannot be
  deleted; use the product's remove control, which marks them removed instead.
- **`/dashboard` needs `?case=<leadId>`.** Without it every dashboard route bounces to the
  "Is this you?" interstitial.
