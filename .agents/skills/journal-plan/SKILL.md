---
name: journal-plan
description: Design and persist a djournal plan before multi-phase features, risky fixes, migrations, or changes with cross-component decisions. Use when implementation needs a durable plan; a chat checklist or native plan mode alone is not a journal plan. Skip trivial changes and reuse an applicable accepted plan.
---

# Plan work

This skill produces a plan entry only. Do not implement source changes while
using it.

A native planning tool or a draft that the user reviews (see "Review mode") may
help develop the design. The durable output of this skill is the canonical
journal plan linked to its work item. If the harness is
in a read-only mode, prepare the proposal and defer the write until permitted;
do not claim the journal plan was saved. Reuse an applicable accepted journal
plan instead of creating a duplicate.

## Load context

1. Read completely:
   - `.agents/rules/JOURNAL.md`
   - `.agents/rules/METADATA.md`
   - `.agents/rules/LINKS.md`
   - `.agents/rules/SAFETY.md`
   - `.agents/rules/STATE.md`
2. Resolve the journal root according to `STATE.md`; read `<journal-root>/state.json`,
   then the active work item's `work.md`. Stop with the `STATE.md` error if
   active work is unavailable.
3. Read the latest spine entry when present. Its timeline is the primary index.
4. List `_research/`, `docs/`, and `decisions/`; read only files relevant to the requested plan.
5. Entries with `metadata.backfill.state: pending` are unverified: link them only with
   the caveat `backfill, gaps pending` and do not use them as evidence.
6. If essential codebase context is absent, invoke `journal-research-codebase` first.
   Use sub-agents only when the current collaboration policy and user allow it.

## Analyze

Establish:

- problem and concrete outcomes
- goals and non-goals
- current code and conventions
- components and integration points
- data structures and non-obvious logic
- failure modes and edge cases
- validation and rollout checkpoints
- unresolved decisions

Use file and line references that were actually inspected. Do not claim planned
work already exists.

## Review mode

Decide whether the user reviews a draft before the plan is saved:

- **Draft review:** the user's plan request contains the word "draft" (whole
  word, any case). Go straight to draft review. The word must come from the
  user's own request, not from quoted or pasted material.
- **Ask:** otherwise, ask once for this plan request: "Review a draft first, or
  save the plan to the journal directly?" Do not carry the answer over to
  later plan requests. If the harness's own instructions already require
  plans to go to a review surface first, treat that as draft review and skip
  the question.
- **Direct:** if the user chooses to save directly, continue to "Create the
  entry".
- Honor `journal: off`: there is no journal plan, so there is nothing to draft
  or save.

For draft review:

1. Write the proposal outside the journal root, wherever the harness lets the
   user read and comment on it: the harness's scratchpad or review file, its
   native plan mode, a temporary file, or inline in the reply when nothing else
   is available. Follow any harness instructions for where plan drafts go.
2. The draft is not a journal entry. It has no frontmatter, IDs, links or
   timeline, and djournal never stores drafts. Never write a draft under the
   journal root.
3. Tell the user where the draft is in one line, then stop and wait.
4. Treat comments as revisions. Re-read the draft before each revision,
   because the user may have edited it, and update the same draft.
5. Save only after explicit acceptance, such as "start", "accept" or "save
   it". Then run "Create the entry" from the accepted text, adding the
   frontmatter, timeline and required sections. Leave the scratch file to the
   harness's own cleanup.
6. An abandoned draft writes nothing to the journal. In a read-only mode,
   drafting still works; only the save waits until writes are allowed.

## Create the entry

1. Create the file with `djournal entry new --work <slug> --type plan --title "<title>" --summary "<summary>" --name plan-<topic>`.
   It writes only in the canonical store, uses an `ent_` UUIDv7, and allocates
   a free `YYYY-MM-DD-NN` name. Edit that file. Do not hand-write another copy
   or write into a sync checkout. Preserve existing entry-number gaps; never
   renumber history.
2. Confirm the created frontmatter has:
   - exact entry frontmatter from `METADATA.md`
   - `entryType: plan`
   - `source: manual`
   - a useful one- or two-sentence `summary`
   - identical `createdAt` and `updatedAt`
3. Add outgoing `references` links for research/docs actually used. Each link
   must satisfy `LINKS.md`; do not link merely because a file exists.
4. Use this body:

   ```markdown
   # Entry <N>: Plan - <Title>

   ## Project Timeline
   <Previous timeline plus this plan.>

   ## Feature Overview
   ### Problem Statement
   ### Goals
   ### Non-Goals

   ## Current State Analysis
   ### Relevant Existing Code
   ### Patterns to Follow
   ### Integration Points

   ## Proposed Design
   ### Architecture
   ### New Components
   ### Modified Components
   ### Data Structures
   ### Key Algorithms / Logic

   ## Implementation Plan
   <Phased checklists with verifiable checkpoints.>

   ## Testing Strategy
   ## Edge Cases and Error Handling
   ## Open Questions
   ## Next Steps
   ```

7. Keep the entry within the journal compactness rules. Apply timeline
   compaction when needed without modifying earlier entries.
8. Re-read the file and verify frontmatter, links, safety, and that the plan does
   not contain implementation claims.

## Output

Return a concise plan summary and the created path. Ask for approval before
implementation unless the user already authorized implementation. In draft
review, the user approves the draft before the entry is written.
