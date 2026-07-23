---
description: End-of-session retro — capture this session's corrections as ledger entries and propose CLAUDE.md fixes.
---

Run a retrospective on THIS conversation. Do not edit any file until I approve the drafts.

1. **Scan the session** for learning moments:
   - Where I corrected you (redirected an approach, rejected an output, said "no, do X").
   - Where an approach was tried and then reverted or abandoned.
   - Where a non-obvious repo trap was discovered the hard way (a command that failed for a
     subtle reason, a wrong assumption about how the code works).

2. **Draft one entry per moment**, matching the existing bullets in CLAUDE.md's
   "Corrections & gotchas" section: a single line `- Don't <trap> — <why it breaks>; <do this
   instead>.` Link file paths inline the way the existing entries do.

3. **Show me every draft and ask which to keep. Never append silently.**

4. **On approval, append** the kept entries to the "Corrections & gotchas" section of CLAUDE.md.
   If an entry genuinely needs more than one line to be useful, instead create a
   `.claude/rules/<name>.md` file with the full write-up and add a one-line pointer to it
   (in the ledger or the rules index) — never paste a long write-up into the ledger.

5. **Flag stale docs:** if the session showed that an existing CLAUDE.md statement is now wrong
   or outdated, propose the correction too — show it and wait for approval before editing.

If nothing worth recording came up, say so and stop.
