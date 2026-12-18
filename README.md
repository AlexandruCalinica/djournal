# djournal

Portable project memory for coding agents, readable by humans.

djournal records the reasoning path of the work: plans, research, decisions,
changes, validation, and next steps. It lets you start in Codex, continue in
Claude Code, switch models, survive context compaction, and still reload the
same project state from plain Markdown.

Code preserves what exists. djournal preserves why it exists.

> **Files are memory. Indexes are projections.**

## Why djournal exists

djournal is built for product and engineering work that moves across sessions,
models, people, and tools.

### Continue across tools

Long coding sessions do not survive tool boundaries well when the only handoff
format is a transcript. A useful session may start in Codex, continue in Claude
Code or Grok Bot, and later resume in Pi or somewhere else. The journal is the
portable handoff layer: each agent can read the same Markdown spine, follow the
same decisions and research links, and close its work in the same structure.

The memory belongs to the project, not to a chat session, model, harness,
database, or proprietary service.

### Preserve the reasoning code cannot show

Code shows what a system does. It rarely shows why it became that way, what was
tried, which constraints mattered, which options were rejected, or what should
happen next.

Chat history preserves too much, with weak structure and poor portability.
Conventional documentation usually captures polished outcomes after the fact.
Static analysis can inspect the code as it is, but it cannot reliably recover
the historical decisions that shaped it.

djournal records that missing layer while the work happens.

### Share institutional knowledge

In AI-accelerated teams, traditional documentation can become stale almost as
soon as it is written. Product specs, implementation notes, and architectural
rationale need to be produced as a by-product of product and engineering work,
not as a separate ritual.

djournal gives that by-product a durable shape. The same entries that let an
agent resume work also become institutional knowledge: reviewable by humans,
searchable with ordinary tools, versioned through Git, and recallable by
whichever model or harness the team uses next.

### Let memory compound

A journal can start from nothing. The first entries are mostly orientation:
current state, open questions, and next steps. As the work accumulates, resume
behavior changes. The agent is no longer guessing from a cold codebase or
wandering through broad exploration. It reloads a shaped history: what mattered
before, what was decided, what remains unresolved, and where the next useful
move probably is.

The journal turns past work into focused guidance.

## Manifesto

1. **Memory should be authored, not inferred.** Decisions and evidence deserve
   explicit records.
2. **The source should be readable.** Humans and agents should consume the same
   artifacts without a translation layer.
3. **History is knowledge.** Diffs, attribution, chronology, and supersession
   explain how the current state came to exist.
4. **Structure should be sufficient, not maximal.** YAML carries stable
   metadata; Markdown carries meaning; links carry relationships.
5. **Tools should remain replaceable.** Memory must survive changes in models,
   agent harnesses, databases, vendors, and retrieval systems.
6. **The workflow should carry the burden.** Maintaining memory should be a
   consequence of meaningful work, not another ritual to remember.

## What djournal records

```text
.journal/
  state.json
  work/<work-item>/
    work.md
    journal/       # plans, implementation, and status
    decisions/     # accepted choices and rationale
    docs/          # durable synthesized references
    _research/     # codebase and web evidence
```

Entries carry structured frontmatter, stable identities, summaries, timestamps,
and typed links. Markdown remains the source of truth.

See [spec.md](spec.md) for the complete data model and workflow contracts.

## How it works

```mermaid
flowchart LR
    R[Request] --> A[Coding agent]
    A --> W[djournal workflow]
    W --> M[Read project memory]
    W --> X[Plan / research / decide]
    W --> C[Complete meaningful work]
    C --> J[Write or update memory]
    J --> M
```

- `AGENTS.md` supplies portable workflow instructions.
- Skills handle planning, research, decisions, documentation, recall, audit,
  reconciliation, and session closure.
- Codex, Claude Code, and Pi integrations provide reminders and closure validation.
- Grok Bot uses the same skills and instructions without session hooks.
- Hooks never create or modify semantic journal entries.
- Read-only and trivial requests do not generate unnecessary ceremony.

## Why plain Markdown and Git

Markdown is immediately useful. It can be read before an ingestion pipeline
runs, searched with ordinary tools, loaded selectively, reviewed line by line,
and versioned with Git. Frontmatter makes important fields deterministic while
links turn the directory into an explicit graph.

Git already distributes code history. djournal lets teams preserve reasoning
history in the same reviewable medium: who changed the memory, when it changed,
what it referenced, and how it evolved. That makes institutional knowledge easy
for people to inspect and easy for agents to recall.

Google Cloud's draft [Open Knowledge Format](https://cloud.google.com/blog/products/data-analytics/how-the-open-knowledge-format-can-improve-data-sharing/)
formalizes the same broad pattern: knowledge as linked Markdown with YAML
frontmatter, portable through Git and independent of the tools that produce or
consume it. djournal is conceptually aligned with that direction, but uses a
domain-specific schema for project history and is not currently
[OKF v0.1](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md)
conformant.

## Why not only RAG or a knowledge graph?

RAG, embeddings, full-text indexes, and graph views are useful retrieval tools.
They are not ideal as the only durable copy of project memory.

| Layer | What it provides |
| --- | --- |
| djournal Markdown | Canonical meaning, provenance, chronology, and links |
| Git | Review, attribution, history, and team exchange |
| Embeddings / RAG | Semantic retrieval over larger corpora |
| Graph projection | Traversal, visualization, and multi-hop retrieval |

Vector and graph indexes are derived representations: they require ingestion,
can become stale, and may change with the model or extraction pipeline. djournal
keeps the authored source inspectable and lets those indexes be rebuilt when
needed. It complements retrieval infrastructure rather than replacing it.

Large context windows help, but they do not replace authored memory. A million
tokens can hold more text; the agent still needs to know what matters.

## Install

Requires Node.js 18 or newer. Run this from the project you want to equip:

```bash
npm install -g djournal
djournal
```

Run `djournal` or `journal` without arguments to open the interactive journal.
Browse work, search with Recall, open entries in your editor, manage sharing,
and inspect project status. Installation, configuration, upgrades, diagnostics,
and uninstall are available from the same menu. `djournal setup` remains an
explicit way to open it, including `--target /path/to/project`.

Existing commands remain available for direct use and automation. The wizard
requires an interactive terminal; use `djournal --help` to see the commands.

The global install gives you the `djournal` and `journal` commands. The
installer targets the current directory and detects Codex, Claude Code, Pi, or
a `.grokbot/` marker. Select explicitly when needed:

```bash
djournal install --harness codex
djournal install --harness claude-code
djournal install --harness pi
djournal install --harness grok-bot
djournal install --all
```

If you do not want a global install, use `npx`:

```bash
npx djournal install
```

Or let your coding agent do it. Ask it, from the project root:

> Read https://raw.githubusercontent.com/AlexandruCalinica/djournal/main/.agents/skills/journal-setup/SKILL.md and follow it to install djournal in this project.

Then use your coding agent normally. Once installed, the bundled
`journal-setup` skill also handles settings, sharing, CLI updates, and project
upgrades: ask your agent, for example, “share this work item with the team” or
“upgrade djournal”.

Install creates a local project marker (`.djournal.json`) and a canonical
per-project store under `~/.djournal/projects/<project-key>/`:

```text
~/.djournal/projects/<project-key>/
  config.json
  .journal/
```

The project store is the private write target. A repository `.journal/` or
standalone journal repo is a projection that receives shared work only after
you opt in.

For Claude Code, install also grants the project access to that exact global
store path in `.claude/settings.json`, plus the safe `journal`/`djournal`
commands used by the workflow. Codex uses runtime sandbox configuration for
filesystem access, so sandboxed Codex sessions must include the generated store
path when they need canonical journal memory.

Pi loads the managed `.pi/extensions/djournal.ts` integration only after the
project is trusted. Approve the project interactively with `/trust` and restart
Pi, or use `pi --approve` for a non-interactive run. Pi has no built-in
filesystem sandbox; when an external sandbox or container is used, expose the
global store referenced by `.djournal.json`.

Grok Bot has no session hooks. `djournal install --harness grok-bot` installs
the shared skills and a Journal Hub recipe under `integrations/grok-bot/`.
Register those skills in Grok, then let engineering bots journal themselves.
See [Grok Bot](docs/grok-bot.md).

## Lifecycle

```bash
djournal status
djournal doctor
djournal update check
djournal config sync.enabled true
djournal share --all
djournal share
djournal pull
djournal sync
djournal upgrade
djournal uninstall
```

Installation preserves existing agent configuration. Uninstallation removes
djournal's tooling while retaining durable project memory and the project
marker so the journal can be revived later.

Existing `AGENTS.md` and `CLAUDE.md` files are never replaced. djournal adds an
owned block, updates only that block, and removes only that block during
uninstall; surrounding project instructions remain untouched.

`share` marks the active work item in the global sharing index. `pull` hydrates
the canonical global store from the Git-backed projection with conservative
three-way reconciliation. `sync` pulls first, then projects and publishes
shared work. Colocated mode leaves product-repository Git operations to the
user; standalone mode performs the configured Git pull and push.

Parallel sessions can bind themselves to different active work items:

```bash
djournal work list --active
djournal work bind 2026-08-14-01-example --session "$DJOURNAL_SESSION_ID"
```

If several work items are active and no session binding exists, the session-start
hook asks the agent to prompt for a choice instead of guessing from recency.

## Fast recall

Use recall directly as a search CLI:

```bash
djournal recall search "billing webhook retries"
djournal recall files src/billing.js --json
djournal recall search "billing webhook retries" --type decision,research --limit 5 --json
```

Or install a harness and ask its agent naturally: “Recall why we chose the
current billing webhook retry strategy.” The bundled `journal-recall` skill calls the
same CLI, selects the best journal paths, reads the canonical Markdown, follows
relevant links, and returns an evidence-backed answer.

Recall uses a private, per-project MiniSearch snapshot to rank relevant work
items and entry paths before reading canonical Markdown. Warm queries reuse the
snapshot; additions, edits, deletes, and work-metadata changes refresh it on the
next search. Use `--no-cache` for a one-call in-memory index. Cache corruption or
write denial is recoverable and never triggers a share, sync, commit, or push.
All bundled skills use the `journal-*` namespace, including `journal-resume`,
`journal-plan`, and `journal-entry`. See [skill names and invocation](docs/installation.md#journal-skill-names-and-invocation)
for the rename mapping and upgrade behavior.

Say "draft" when you ask for a plan, for example "draft a plan for the auth
migration", to review it in your agent's scratchpad, plan mode, or reply before
it is saved. Without that word, the agent asks whether you want a draft first.
djournal stores only the accepted plan. See [Review a draft plan first](docs/djournal-in-practice.md#review-a-draft-plan-first).

See [Fast recall](docs/recall.md) for standalone CLI examples, agent behavior,
filters, and cache lifecycle details.

At session start, djournal reads a user-local npm release cache and reports a
known CLI or project-asset update every session until it is installed. Stale
release data is refreshed in the background at most once every 24 hours. Run
`djournal update check` for an immediate check, or disable passive checks with
`djournal config updates.enabled false` or `NO_UPDATE_NOTIFIER=1`.

## Status

Codex, Claude Code, Pi, and Grok Bot are supported. OpenCode and Zed adapters are planned. Grok Bot is instruction and skill only.

Git-backed sharing and automatic sync are opt-in so local-only work remains
private by default.

## Contributing and releases

Pull request titles use Conventional Commit form, such as
`feat(installer): support zed` or `fix: preserve existing hooks`. Merges to
`main` are released automatically after the initial npm/OIDC bootstrap. Before
1.0, breaking changes increment the minor version; from 1.0 onward they
increment the major version.

djournal is licensed under the [Apache License 2.0](LICENSE).

## Documentation

- [Installation and repository layouts](docs/installation.md)
- [Grok Bot](docs/grok-bot.md)
- [Fast recall: CLI and agent usage](docs/recall.md)
- [Remote Git sync setup](docs/remote-sync.md)
- [Read-only team journal access](docs/read-only-team-journal.md)
- [Architecture and data model](docs/architecture.md)
- [Visibility and sharing](docs/visibility-and-sharing.md)
- [Djournal in practice](docs/djournal-in-practice.md)
- [Uninstalling and reinstalling](docs/uninstalling.md)
