"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const YAML = require("yaml");

const root = path.resolve(__dirname, "..");

function read(relative) {
  return fs.readFileSync(path.join(root, relative), "utf8");
}

test("journal-plan offers draft review without storing drafts", () => {
  const plan = read(".agents/skills/journal-plan/SKILL.md");
  const codex = read(".agents/skills/journal-plan/agents/openai.yaml");

  assert.match(plan, /## Review mode/);
  assert.match(plan, /contains the word "draft" \(whole\s+word, any case\)/);
  assert.match(plan, /otherwise, ask once for this plan request/);
  assert.match(plan, /Do not carry the answer over to\s+later plan requests/);
  assert.match(plan, /djournal never stores drafts/);
  assert.match(plan, /Never write a draft under the\s+journal root/);
  assert.match(plan, /Re-read the draft before each revision/);
  assert.match(plan, /already require\s+plans to go to a review surface first, treat that as draft review/);
  assert.match(plan, /Save only after explicit acceptance/);
  assert.doesNotMatch(plan, /also authorizes implementation/);
  assert.match(plan, /An abandoned draft writes nothing to the journal/);
  assert.match(plan, /only the save waits until writes are allowed/);
  assert.match(plan, /Honor `journal: off`/);
  assert.ok(plan.indexOf("## Review mode") < plan.indexOf("## Create the entry"), "review mode must precede entry creation");
  assert.doesNotMatch(codex, /\bdraft\b/i, "the Codex default prompt must not opt every invocation into draft review");
});

test("recall reinforcement is workflow-owned and recall remains read-only", () => {
  const recall = read(".agents/skills/journal-recall/SKILL.md");
  const workflow = read(".agents/skills/journal-workflow/SKILL.md");
  const journal = read(".agents/skills/journal-entry/SKILL.md");
  const reinforce = read(".agents/skills/journal-reinforce/SKILL.md");

  assert.match(recall, /Recall remains read-only/);
  assert.match(recall, /Reinforcement signal/);
  assert.match(recall, /The surrounding workflow, not recall/);

  assert.match(workflow, /Recall reinforcement/);
  assert.match(workflow, /Immaterial recall: answer from sources and finish `not-needed`/);
  assert.match(workflow, /route durable evidence to `journal-research-codebase`, `journal-research-web`,\n   `journal-decision`, `journal-document`, or `journal-reinforce`/);

  assert.match(journal, /Include recalled journal entries when recall materially affected/);
  assert.match(journal, /recalled spine or supporting entries that materially affected/);

  assert.match(reinforce, /name: journal-reinforce/);
  assert.match(reinforce, /Link recalled journal evidence/);
  assert.match(reinforce, /without turning recall into a writer/);
  assert.match(reinforce, /Closed body edits: avoid them/);
});

test("journal catalog has matching names and folders with automatic invocation available", () => {
  const directory = path.join(root, ".agents/skills");
  const names = fs.readdirSync(directory).filter((name) => fs.statSync(path.join(directory, name)).isDirectory());
  assert.equal(names.length, 17);
  for (const name of names) {
    assert.match(name, /^journal-[a-z0-9-]+$/);
    const text = read(`.agents/skills/${name}/SKILL.md`);
    const metadata = YAML.parse(text.split("---")[1]);
    assert.equal(metadata.name, name);
    assert.equal(typeof metadata.description, "string");
    assert.ok(metadata.description.trim().length > 0);
    assert.notEqual(metadata["disable-model-invocation"], true);
    const uiFile = path.join(directory, name, "agents/openai.yaml");
    if (fs.existsSync(uiFile)) {
      const ui = YAML.parse(fs.readFileSync(uiFile, "utf8"));
      assert.notEqual(ui.policy?.allow_implicit_invocation, false);
      assert.ok(ui.interface.default_prompt.includes(`$${name}`));
    }
  }
  assert.ok(names.includes("journal-entry"));
  assert.ok(names.includes("journal-workflow"));
});

test("portable routing references resolve to the current journal skill catalog", () => {
  const names = fs.readdirSync(path.join(root, ".agents/skills"));
  const files = ["AGENTS.md", ".agents/rules/AUTOMATION.md", ".agents/rules/STATE.md",
    ...names.map((name) => `.agents/skills/${name}/SKILL.md`)];
  for (const file of files) {
    const text = read(file);
    for (const match of text.matchAll(/`(journal-[a-z0-9-]+)`/g)) {
      assert.ok(names.includes(match[1]), `${file}: unknown skill ${match[1]}`);
    }
    for (const match of text.matchAll(/\.agents\/skills\/([a-z0-9-]+)\/SKILL\.md/g)) {
      assert.ok(fs.existsSync(path.join(root, match[0])), `${file}: broken skill path ${match[0]}`);
    }
  }
});

test("closed marker instructions use the canonical logical journal path", () => {
  const agents = read("AGENTS.md");
  const workflow = read(".agents/skills/journal-workflow/SKILL.md");
  const contract = read(".agents/adapters/contract.md");

  for (const instructions of [agents, workflow]) {
    assert.match(instructions, /journal-status: closed \.journal\/work\/<slug>\/journal\/<entry>\.md/);
  }
  assert.match(agents, /global-store projects, hooks resolve that prefix through/);
  assert.match(workflow, /Always emit the logical repository-relative `\.journal\/\.\.\.` path/);
  assert.match(contract, /checker may accept journal-root-relative `work\/\.\.\.` as a compatibility form/);
});

test("journal-setup drives the CLI non-interactively and confirms outward actions", () => {
  const setup = read(".agents/skills/journal-setup/SKILL.md");
  assert.match(setup, /Never run bare `djournal`, `journal`, or `djournal setup`/);
  assert.match(setup, /djournal install --harness <list> --yes --dry-run/);
  assert.match(setup, /Never hand-edit `\.djournal\.json`/);
  assert.match(setup, /Ask before global or outward-facing actions/);
  for (const command of ["djournal config", "djournal share --work", "djournal sync --work", "djournal pull",
    "djournal update check", "npm install -g djournal@latest", "djournal upgrade", "djournal doctor", "djournal uninstall"]) {
    assert.ok(setup.includes(command), `journal-setup is missing ${command}`);
  }
  for (const key of ["sync.enabled", "sync.mode", "sync.path", "sync.auto", "updates.enabled", "updates.intervalHours"]) {
    assert.ok(setup.includes(`\`${key}\``), `journal-setup is missing config key ${key}`);
  }
});

test("work initialization and switching pull before enumerating canonical work", () => {
  const init = read(".agents/skills/journal-init-work/SKILL.md");
  const switching = read(".agents/skills/journal-switch/SKILL.md");

  for (const instructions of [init, switching]) {
    assert.match(instructions, /Run `djournal pull`/);
    assert.match(instructions, /Stop and\s+report .*pull conflict/i);
  }
});

test("shared agents get a store path, a session id, and an entry command", () => {
  const state = read(".agents/rules/STATE.md");
  const setup = read(".agents/skills/journal-setup/SKILL.md");
  const entry = read(".agents/skills/journal-entry/SKILL.md");
  const init = read(".agents/skills/journal-init-work/SKILL.md");
  const resume = read(".agents/skills/journal-resume/SKILL.md");
  assert.match(state, /\.djournal-projection\.json/);
  assert.match(state, /DJOURNAL_SESSION_ID/);
  assert.match(state, /djournal entry new/);
  assert.match(setup, /several agents share one user account/);
  assert.match(setup, /npm install -g/);
  assert.match(setup, /Runtimes without those hooks do not run it/);
  assert.match(setup, /Do not use it when the agent was given a fixed install root/);
  assert.match(entry, /djournal entry new/);
  assert.match(init, /djournal work new/);
  assert.match(resume, /DJOURNAL_SESSION_ID/);
  assert.match(resume, /state\.json` is shared by every agent/);
});

test("resume asks for a work item before loading context when several are active", () => {
  const resume = read(".agents/skills/journal-resume/SKILL.md");
  assert.match(resume, /ask the user to choose one\s+before loading any work item's context/);
  assert.match(resume, /do\s+not present a guessed item as where the user left off/);
});

test("backfill skills reconstruct drafts with gap markers and only gap filling edits them", () => {
  const backfill = read(".agents/skills/journal-backfill/SKILL.md");
  const gaps = read(".agents/skills/journal-backfill-gaps/SKILL.md");
  const metadata = read(".agents/rules/METADATA.md");
  const journal = read(".agents/rules/JOURNAL.md");
  assert.match(metadata, /`generated_from_git_history`/);
  assert.match(metadata, /\[backfill-required-by-<author-slug>\]/);
  assert.match(metadata, /Never use an email address/);
  assert.match(metadata, /never from\nthe UUIDv7 timestamp/);
  assert.doesNotMatch(metadata, /backfill:\n(?:.*\n)*?\s+gaps:/);
  assert.match(journal, /## Work Done \(reconstructed from git\)/);
  assert.match(journal, /Only `journal-backfill-gaps` edits its body/);
  assert.match(backfill, /Always present this report[^]*?ask the user to\s+confirm before writing/);
  assert.match(backfill, /never\n  `active`|never `active`/);
  assert.match(backfill, /Never an\s+email/);
  assert.match(backfill, /never a broad area across unrelated time/);
  assert.match(backfill, /\*\*Attach follow-ups:\*\*/);
  assert.doesNotMatch(backfill, /Prefer fewer/);
  assert.match(backfill, /`metadata\.backfill\.evidence\.repositories`/);
  assert.match(backfill, /\*\*Feature mode \(default\):\*\*/);
  assert.match(backfill, /Do\s+not\s+read\s+history\s+until\s+the\s+(?:user|human)\s+confirms/);
  assert.match(backfill, /git log --first-parent/);
  for (const checkpoint of ["C1 Scope", "C2 Footprint", "C3 History", "C4 Report"]) assert.ok(backfill.includes(checkpoint), checkpoint);
  assert.match(backfill, /Never move past a\s+checkpoint on an assumption/);
  assert.match(backfill, /\*\*possibly related\*\*/);
  assert.match(backfill, /--diff-filter=A/);
  assert.match(backfill, /never\s+pick one silently/);
  assert.match(backfill, /references`\s+its\s+footprint\s+research\s+entry/);
  assert.match(metadata, /Reruns match `\(repository, commit\)`/);
  assert.doesNotMatch(metadata, /evidence:\n\s+commits:/);
  assert.match(backfill, /Do not change `state\.json` or session bindings/);
  assert.match(backfill, /git tag --contains <hash> --sort=creatordate/);
  assert.match(backfill, /--no-merged=<mainline>/);
  assert.match(backfill, /squash\s+merges keep the subject/);
  assert.match(backfill, /Do not fetch; report when the local\s+branch is behind/);
  assert.match(backfill, /gh pr view <n> --json createdAt/);
  assert.match(backfill, /ask the user once before the first query/);
  assert.match(backfill, /unmerged work[^]*?means `paused`/i);
  assert.match(metadata, /`pr-opened`/);
  assert.match(backfill, /git remote get-url origin/);
  assert.match(backfill, /never the local folder\s+name/);
  assert.match(metadata, /not a local folder nickname/);
  assert.match(backfill, /same `origin` URL are\s+one repository/);
  assert.match(backfill, /Check ticket keys first/);
  assert.match(backfill, /An AI agent or bot cannot answer a gap/);
  assert.match(gaps, /This is the only skill that edits a pending backfilled entry/);
  assert.match(gaps, /the body wins/);
  assert.match(gaps, /### Memory cues/);
  assert.match(gaps, /What the code shows/);
  assert.match(gaps, /Cues prompt the human; they are not answers/);
  assert.match(gaps, /keep the\s+hedge/);
  for (const name of ["resume", "recall", "audit", "reconcile", "entry", "plan", "decision", "document", "reinforce"]) {
    assert.match(read(`.agents/skills/journal-${name}/SKILL.md`), /backfill/, `journal-${name} lacks the pending-backfill guard`);
  }
  const routes = read(".agents/rules/AUTOMATION.md");
  assert.match(routes, /`journal-backfill` \|/);
  assert.match(routes, /`journal-backfill-gaps` \|/);
});
