---
name: journal-backfill-gaps
description: Fill the gaps in journal entries reconstructed from git history by asking the human who knows. Use to list open backfill markers, answer them, review a backfilled entry, or mark a backfill complete.
---

# Fill backfill gaps

Find `[backfill-required-by-<author-slug>]` markers in entries with
`source: generated_from_git_history`, ask the human, and replace each marker
with the answer. This is the only skill that edits a pending backfilled entry.

## Scope

Interpret arguments as:

- default: open markers in the active work item
- `--all`: open markers in every work item
- `<slug>`: one work item
- `--author <slug>`: only markers addressed to that author slug
- `--entry <path>`: one entry

## Load contracts

Read completely:

- `.agents/rules/JOURNAL.md` (Backfilled entries)
- `.agents/rules/METADATA.md` (Backfilled entries)
- `.agents/rules/LINKS.md`
- `.agents/rules/SAFETY.md`
- `.agents/rules/STATE.md`

Resolve the journal root according to `STATE.md`.

## List

Index entries in scope with `source: generated_from_git_history`. For each,
find the open markers: lines that start with `[backfill-required-by-`,
optionally after a list prefix (`- `, `* `, `1. `). Report, oldest `createdAt` first:

- entry path, title, date, and `metadata.backfill.state`
- each marker: section heading, author slug, prompt
- entries whose `state` disagrees with their markers

## Fill

Work through one entry at a time, in chronological order, so later answers can
build on earlier ones:

1. Show the entry's title, date, evidence (ticket keys, and commits, PRs and
   tags per repository), the section, and the marker prompt.
2. Gather memory cues for the marker (see Memory cues) and show them under
   "What the code shows".
3. Ask a specific question built from the cues, not the bare prompt. When the
   cues suggest likely answers, offer them as options ("was it A, or B?") and
   always leave room for another answer. Accept "skip" (leave the marker),
   "unknown" (replace the marker with `Not recorded; unknown at backfill.`), or
   an answer.
4. Replace the marker line with the answer, written in the section's style.
   Keep the human's facts; do not add rationale they did not give. Apply
   `SAFETY.md` redaction to the answer.
5. When the answer states a decision that belongs in its own entry and none
   exists, ask before creating one through `journal-decision`; link it with the
   same caveat rules.
6. A date correction from the human sets `createdAt` and
   `metadata.backfill.dateBasis: manual`. Do not rename the file; report the
   filename date mismatch instead.

### Memory cues

People remember outcomes better than mechanisms. Cues from the code help them
recall the cause, the incident, and how it was checked. Gather two to four,
read-only, from the cited commits (`git -C <repo> show <hash>`) and nearby
history, choosing what fits the marker's section:

- **The key change:** the condition, signature, or config line the commit
  turns on, as a short excerpt (at most five lines; `SAFETY.md` redaction),
  restated in one plain sentence (for example, "an installed file that differs
  from the recorded hash but already equals the incoming version is no longer
  a conflict").
- **What the test reproduces:** the name and setup of tests added by the
  commit, which often replay the original failure.
- **Error and log text:** error codes, messages, and log lines the commit adds,
  removes, or handles (`ASSET_CONFLICT`); people remember what they saw.
- **Neighbors in time:** commits, tags, and releases just before and after on
  the same files or in the same days (a patch release shortly after a
  feature release suggests the feature exposed the bug).
- **Leftovers:** TODO/FIXME comments, reverts, follow-up fixes, and whether
  the code still exists today (`git log -1 -- <path>`, `git grep`).
- **Earlier answers:** facts already filled in this work item or in the
  footprint research.

Cues prompt the human; they are not answers. Never write a cue into the entry
as a fact unless the human confirms it, and then write it in their words or
as "confirmed by <author-slug>". When the human answers "probably", keep the
hedge.

After each entry:

- Set `metadata.backfill.state: complete` when no marker remains, otherwise
  leave it `pending`.
- Correct a `state` that disagrees with the markers; the body wins.
- Update `updatedAt`; preserve `id`, `createdAt` (unless corrected), `source`,
  and `evidence`.
- Re-read the file and validate YAML and links.

Never delete an entry or marker without the human's answer, never change
visibility, and never edit hand-written entries.

## Report

End with entries completed, markers answered, skipped, and remaining per
author slug. Filling gaps is a meaningful journal change; close it through the
project's normal closure rules.
