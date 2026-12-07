---
name: journal-backfill
description: Reconstruct draft journal history from git for a named feature, or for a whole commit range, across one or more repositories. Use to backfill work items, entries, and links for work done before the journal existed, starting from what exists today and leaving gap markers where intent, rationale, or architecture must come from a human.
---

# Backfill the journal from git history

Reconstruct draft journal entries from git and mark what git cannot show. Writes
only reconstructed drafts and the present-state research they rest on;
`journal-backfill-gaps` fills the drafts later with a human. Never invent intent,
rationale, options, architecture, or outcomes.

## Modes and arguments

- **Feature mode (default):** backfill one named feature across the repositories
  it touches, starting from its present-day code. Use for any project with long
  or multi-repository history.
- **Range mode (`--range <rev-range>`):** reconstruct a whole commit range of one
  repository. Use only for small repositories or when the user asks for it.

Arguments:

- `--feature "<name>"`: the feature; ask for it when absent in feature mode
- `--repos <a,b>`: repositories to consider (default: every git top-level at or
  under the project root). Clones and worktrees with the same `origin` URL are
  one repository: read the one whose mainline ref is newest and report the rest.
- `--paths <p,q>`, `--ticket <KEY-1>`: optional hints that seed the footprint
- `--since <date>`: oldest commit date to read
- `--work <slug>`: add entries to one existing work item
- `--root <path>`: write to this journal root instead of the resolved one (use a
  scratch root for evaluation)
- `--dry-run`: stop after the report; every run produces the report first

Never infer an ambiguous scope for writes.

## Load contracts

Read completely:

- `.agents/rules/FEAT.md`
- `.agents/rules/JOURNAL.md`
- `.agents/rules/METADATA.md` (especially Backfilled entries)
- `.agents/rules/LINKS.md`
- `.agents/rules/SAFETY.md`
- `.agents/rules/STATE.md`

Resolve the journal root according to `STATE.md`, unless `--root` is given.

## Common rules for reading git

- Run read-only git commands with `git -C <repo>`. Never fetch, deepen, check
  out, or otherwise change a repository without asking.
- Warn about shallow clones (`git rev-parse --is-shallow-repository`); their
  history ends early.
- Mainline: the default branch, or its remote-tracking ref (`origin/main`)
  when that is ahead of the local branch. Do not fetch; report when the local
  branch is behind.
- Use `%aN` so `.mailmap` applies. Note authors that look like one person under
  several names and suggest a `.mailmap`; do not merge them yourself.
- Skip release commits (`chore(release)`, version-only bumps) and bot authors
  (`[bot]`, `dependabot`, `renovate`, release automation).
- You may read a diff to understand a change. Entries cite only subjects,
  bodies, hashes, PR numbers, ticket keys, tags, paths, and short redacted
  excerpts (`SAFETY.md`). Replace secret-like values with `[REDACTED]`.
- Repository labels: the canonical repository name tracked in git, the last
  path segment of `git remote get-url origin` without `.git`
  (`git@github.com:acme/acme-api.git` → `acme-api`), never the local folder
  name, which may be a nickname. Without an `origin`, or when remotes disagree,
  ask the user; never pick one silently. Report other labels the store already
  uses for the same repository, but do not rewrite them.
- Release tags: the first release that shipped a commit is the oldest tag
  containing it, `git tag --contains <hash> --sort=creatordate | head -1`.
  Record it in the unit's `tags`; omit it when no tag contains the commit.
- GitHub data (`gh pr view`, `gh pr list`) is optional. Use it only when `gh`
  is installed and authenticated, and ask the user once before the first query.

## Feature mode

### Steering checkpoints

The human steers feature mode; the agent proposes. At each checkpoint below,
present a short proposal with the reason for every item, ask focused questions,
apply the answer, and repeat until the human confirms. Never move past a
checkpoint on an assumption. Accept "you decide" only for the item it answers.

- **C1 Scope** (F1): what the feature is and where it lives
- **C2 Footprint** (F2): which files and symbols make up the feature today
- **C3 History** (F3): which commits belong to the feature
- **C4 Report**: the proposed entries, before any write

Keep each checkpoint brief: a table or short list, and at most three questions.

### F1. Ask (C1)

Ask what the feature does and where it lives. Collect any of: repositories,
directories, file or symbol names, ticket keys or PRs the human remembers, and
how far back to go. When the human does not know, propose candidate areas from a
quick name search (repository, directory, and why it matched) and ask them to
pick. List the candidate repositories with commit counts, first commit date,
and shallow status.

### F2. Map the present-day footprint (C2)

Research what exists today before reading any history. Per repository, search
the working tree (`git ls-files`, `git grep`, file and symbol names) for the
feature's names, hints, routes, config keys, environment flags, and messages.
Propose the footprint in three groups, each item with its reason:

- **core**: files and directories that implement the feature, with purpose,
  central symbols (types, functions, endpoints, tables, events), and contracts
  shared between repositories (APIs, schemas, queues, packages)
- **maybe**: shared files where only part concerns the feature (CLI entry
  points, installers, configuration), and tests and docs that cover it
- **excluded**: vendored, generated, or unrelated matches

Ask the human to move items between groups, add missing areas, or narrow it.
History is read for core paths; for maybe paths only with `-G`/`-S` on the
feature's symbols. Do not read history until the human confirms. If the
feature cannot be found, stop and ask for better hints.

The confirmed footprint becomes a `research` entry in the feature's work item,
written with the drafts. It records present-state facts, so it uses
`source: manual`, the current time, and the `journal-research-codebase` body
shape. If the human stops here, offer to save the footprint alone.

### F3. Walk history from the footprint

Per repository, read only history that touched the footprint:

- `git log --first-parent --format='%H%x1f%h%x1f%aN%x1f%aI%x1f%s%x1f%b%x1e' [--since=<date>] -- <paths>`
  on the mainline branch. First-parent history gives about one commit per
  merged PR, the natural unit for an entry.
- `git log --diff-filter=A --format='%h %aI' -- <paths>` to find when each
  footprint file was created. By default, read back to the oldest creation date.
- `git log --follow -- <file>` or `-M --name-status` for central files, so
  renames do not cut history short.
- `git log -S<symbol>` or `-G<regex>` for central symbols whose code moved.
- Stop at 200 mainline commits per repository by default. Report when the cap
  or `--since` cut history, and go further only when the user asks.
- Unmerged work: `git for-each-ref --no-merged=<mainline> --format='%(refname:short)' refs/heads refs/remotes`,
  then `git log <mainline>..<branch> -- <paths>` for each branch. Keep a
  branch only when it has footprint commits newer than the newest feature
  commit on mainline and some commit subject not found on mainline (squash
  merges keep the subject, minus the ` (#N)` suffix, so already-merged
  branches drop out). Treat a local branch and its remote copy as one. With
  `gh`, also `gh pr list --state open` for PRs touching the footprint. Propose
  them under **possibly related** with the branch or PR name.

Then run checkpoint C3. Propose the commits in three groups, each with its
reason:

- **feature**: commits whose subject, body, or ticket key is about the feature
- **incidental**: commits that touch the footprint but are about something
  else (renames, formatting, unrelated refactors); proposed for exclusion.
  Check ticket keys first: a commit sharing a ticket key with a feature commit
  in any repository is never incidental, whatever its subject says.
- **possibly related**: commits outside the footprint that may belong, such as
  commits sharing a ticket key with feature commits, PRs named in feature
  commit bodies, and fixes released in the same tag window as the feature
  (at most 15, newest first)

Ask the human to include or exclude, and whether any work they remember is
missing (fixes elsewhere that unblocked the feature, follow-ups in other
repositories, abandoned attempts). Add what they name, with
`reason: named by user` in the report.

### F4. Correlate and cluster

The entry unit, in order of preference:

1. a ticket key (`[A-Z][A-Z0-9]+-[0-9]+`) in subjects or bodies, spanning every
   repository whose commits carry it
2. a PR (`(#NN)`, `Merge pull request #NN`) within one repository
3. a mainline commit

Join units across repositories by ticket key first, then by a shared contract or
symbol changed on both sides, then by time proximity of a few days. Give the
reason for every cross-repository join in the report.

If more than about 40 spine entries would result, offer to narrow the date range
or footprint, or to summarize older history into milestone entries, one per
release tag or quarter.

The feature is one work item, or the one given by `--work`.

## Range mode

### R1. Collect

From the repository root:

- `git log --reverse --format='%H%x1f%h%x1f%aN%x1f%aI%x1f%s%x1f%b%x1e' <range>`
- `git tag --sort=creatordate --format='%(refname:short) %(creatordate:iso-strict)'`
- `git log --format='%h' --merges <range>` to identify merge commits
- `git show --stat --format= <hash>` for changed paths when subjects are unclear

Use merge commits only as boundaries when their branch commits are present.

### R2. Cluster commits

1. **PR number:** commits sharing `(#NN)` or `Merge pull request #NN` form one
   cluster. A squash-merged PR is one commit and one cluster.
2. **Conventional scope and time:** without PR numbers, group consecutive
   commits with the same type and scope (`feat(recall)`, `fix(hooks)`) or the
   same touched paths, within a few days of each other.
3. **Tags:** never merge clusters across a release tag unless commit text
   clearly continues the same change.

### R3. Group clusters into work items

Without `--work`, a work item is a feature and its follow-ups, or a contiguous
stream of work in one area; never a broad area across unrelated time:

- **Start** a work item for each `feat` cluster, and for each `fix` that solves
  a substantial problem of its own (its body explains a distinct failure, or it
  changes behavior across several files), unless one of the next two rules
  joins it to an existing work item; those rules take precedence.
- **Continue a stream:** a `feat` cluster joins the immediately preceding work
  item when it extends the same scope or top-level paths. Small unrelated fixes
  between them do not break the stream; an unrelated feature does.
- **Attach follow-ups:** a `fix`, `test`, `docs`, or `refactor` cluster joins the
  earlier work item it completes or corrects, even with other work between,
  when its commit text names that feature or PR, or it changes the same paths
  with the same conventional scope.
- **Small leftovers:** a fix or chore tied to no work item joins the work item
  active at its date, or is listed as unassigned for the user to place.
- Never merge non-contiguous features only because they share an area.

Give the reason for each join in the report (stream, named PR, shared paths and
scope, or date).

## Skip already-journaled history

Before proposing entries, index existing entries under the target root:

- Collect every `(repository, commit)` pair in any entry's
  `metadata.backfill.evidence.repositories`. Skip those commits; short and full
  hashes match by prefix within the same repository.
- Note hand-written work items and entries whose feature, dates, titles, PRs,
  ticket keys, or hashes overlap. Report the overlap and exclude it unless the
  user confirms backfilling it anyway.

## Classify each unit

- One implementation entry (`entryType: implementation`) per unit.
- Add a decision entry when the unit contains `BREAKING CHANGE:`, a `!` type, a
  stated choice between options, a supersession, or a revert. Fill Context and
  Decision from the commit text; mark Options Considered and Rationale as gaps
  unless the commit states them.
- Add a status entry only for an explicit pause, abandonment, or revert.
- Do not create plan or doc entries; history does not record plans. The only
  research entry is the feature-mode footprint.

## Dry-run report and confirmation

Always present this report (checkpoint C4 in feature mode) and ask the user to
confirm before writing:

- mode, target root, repositories with labels, bounds (`--since`, caps hit,
  shallow clones), commits considered, skipped, and already backfilled
- feature mode: the confirmed footprint summary
- overlap with hand-written journal history
- proposed work items with title, status, and date range
- per unit: repositories, commits, PRs, ticket keys, tags, join reasons,
  proposed entries and types, date with its `dateBasis`, and the gap markers
  each would carry
- author names that may be the same person
- secret-like content redacted (category and commit only, never the value)

Apply the user's merges, splits, renames, and exclusions, then write.

## Write entries

Follow the templates in `JOURNAL.md` and the shape in `METADATA.md` Backfilled
entries:

- `source: generated_from_git_history`
- `metadata.backfill.state: pending` while any marker remains
- `metadata.backfill.feature` in feature mode
- `metadata.backfill.evidence` with `tickets` and per-repository `commits`,
  `prs`, and `tags` (omit empty lists)
- `createdAt` approximates when the work was done, not when it merged (UTC,
  millisecond ISO format); `updatedAt` is the real write time. Choose
  `metadata.backfill.dateBasis` in this order:
  1. merge commit: the author date of the merged branch's latest commit
     (`git log -1 --format=%aI <merge>^2`), `last-commit`
  2. squash or rebase merge with `gh` allowed: the PR's creation date
     (`gh pr view <n> --json createdAt`), `pr-opened`
  3. otherwise: the author date of the unit's latest mainline commit,
     `last-commit`. For a squash merge this is the merge date, which can be
     days late; add a marker under Work Done asking when the work was done.
- `metadata.codeReferences` for the main changed paths, `relation: changes`,
  with the same `repository` labels
- filename date taken from `createdAt`; sequence `NN` per directory and date
- spine `entryNumber` in chronological order within a new work item; with
  `--work`, take the next unused numbers and never renumber existing entries
- `createdBy` resolved for the person running the backfill, per `METADATA.md`

Body rules:

- Spine entries use `## Work Done (reconstructed from git)`, listing what the
  commits show with repository, hashes, PRs, and ticket keys.
- Place `[backfill-required-by-<author-slug>] <prompt>` in each section that
  needs human knowledge: rationale, options, architecture intent, validation
  not visible in history, and next steps at that point in time.
- Start the marker line with the marker, or with a list prefix and then the
  marker (`1. [backfill-required-by-…]` in numbered Next Steps).
- `<author-slug>` is the unit's primary author name, slugged exactly as in
  `METADATA.md` (`Ada Lovelace` → `ada-lovelace`), or `unknown`. Never an
  email. Mention co-authors from `Co-authored-by` trailers by name in the
  prompt only.
- An AI agent or bot cannot answer a gap (`Cursor Agent`, `Claude`, `Codex`,
  `Copilot`, `[bot]` names). Address the marker to the human who merged the
  unit (the merge commit's author), else a human `Co-authored-by`, else the
  committer, else `unknown`. Say in the report who was chosen and why.
- Write the Project Timeline from the reconstructed spine so far.
- Fill `summary` with one factual sentence from the commits.

When creating a work item, write `work.md` per `FEAT.md` with:

- the feature name as title in feature mode
- slug date from the first commit's author date, next free daily sequence
- `createdAt` from that first commit; `updatedAt` the real write time
- `status: completed` when the history shows the work finished, otherwise
  `paused`; never `active`. Included unmerged work (an open branch or PR)
  means `paused`; its entries cite the branch or PR and carry a marker asking
  whether it is still in progress.
- `visibility: local_only`
- `metadata.backfill` with `feature` (feature mode) and `evidence` for the
  whole range

Do not change `state.json` or session bindings.

## Link

- Every backfilled entry of a feature `references` its footprint research entry.
- An implementation entry `references` its decision entry.
- A newer decision `supersedes` an older one only when the commit text states it.
- Consecutive spine entries in a work item may `relates_to` when one continues
  the other.
- Follow every invariant in `LINKS.md`. Do not link backfilled entries into
  hand-written entries.

## Verify and report

After writing, re-read each file. Validate YAML, UUIDv7 IDs, `workItemId`,
timestamps, link endpoints, and that no email address or secret appears in a
marker or body. Report:

- files written, grouped by work item
- open markers per author slug
- validation results
- next step: run `journal-backfill-gaps`

Backfill does not write a session journal entry for the work it reconstructed.
The project's own closure rules still apply to the session.
