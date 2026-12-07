"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/temp");
const test = require("node:test");

const { handle } = require("../.agents/adapters/shared/journal-hook.js");

function fixture() {
  const root = makeTempDir("journal-hook-");
  const work = "2026-07-01-01-test-work";
  const entry = `.journal/work/${work}/journal/2026-07-01-01-test.md`;
  fs.mkdirSync(path.join(root, ".agents/rules"), { recursive: true });
  fs.mkdirSync(path.dirname(path.join(root, entry)), { recursive: true });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "# Test\n");
  fs.writeFileSync(path.join(root, ".agents/rules/AUTOMATION.md"), "# Test\n");
  fs.writeFileSync(path.join(root, ".journal/state.json"), JSON.stringify({ active_work_name: work }));
  fs.writeFileSync(path.join(root, `.journal/work/${work}/work.md`), "---\nid: wi_test\n---\n");
  fs.writeFileSync(path.join(root, entry), "---\nid: ent_test\nentryType: implementation\n---\n");
  return { root, work, entry };
}

function writeWork(root, slug, body = "---\nid: wi_test\n---\n") {
  const entry = `.journal/work/${slug}/journal/2026-07-01-01-test.md`;
  fs.mkdirSync(path.dirname(path.join(root, entry)), { recursive: true });
  fs.writeFileSync(path.join(root, `.journal/work/${slug}/work.md`), body);
  fs.writeFileSync(path.join(root, entry), "---\nid: ent_test\nentryType: implementation\n---\n");
  return entry;
}

function run(payload) {
  return handle(payload);
}

test("session start reports active work from a nested cwd", () => {
  const { root, work } = fixture();
  const nested = path.join(root, "src/deep");
  fs.mkdirSync(nested, { recursive: true });
  const output = run({ cwd: nested, hook_event_name: "SessionStart" });
  assert.match(output.hookSpecificOutput.additionalContext, new RegExp(work));
});

test("hook reminders point to installed journal skills without routing opted-out requests", () => {
  const { root } = fixture();
  const start = run({ cwd: root, hook_event_name: "SessionStart" }).hookSpecificOutput.additionalContext;
  const prompt = run({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: "Continue this project" }).hookSpecificOutput.additionalContext;
  for (const name of ["journal-resume", "journal-recall", "journal-plan"]) {
    assert.ok(start.includes(name));
    assert.ok(fs.existsSync(path.join(__dirname, "../.agents/skills", name, "SKILL.md")));
  }
  assert.match(start, /first substantive request of this session, run `djournal recall search "<subject>"`/);
  assert.match(start, /even for read-only questions/);
  assert.ok(prompt.includes("journal-workflow"));
  const optedOut = run({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: "journal: off continue this project" }).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(optedOut, /journal-(?:workflow|resume|recall|plan)/);
  assert.match(optedOut, /journal-status: off/);
});

test("session start prompts when multiple active work items are available", () => {
  const { root, work } = fixture();
  fs.writeFileSync(path.join(root, `.journal/work/${work}/work.md`), [
    "---",
    "id: wi_test",
    `slug: ${work}`,
    "title: First Work",
    "status: active",
    "---",
    "",
  ].join("\n"));
  const second = "2026-07-02-01-second-work";
  writeWork(root, second, [
    "---",
    "id: wi_second",
    `slug: ${second}`,
    "title: Second Work",
    "status: active",
    "---",
    "",
  ].join("\n"));

  const output = run({ cwd: root, hook_event_name: "SessionStart" });

  assert.match(output.hookSpecificOutput.additionalContext, /Multiple active work items/);
  assert.match(output.hookSpecificOutput.additionalContext, new RegExp(work));
  assert.match(output.hookSpecificOutput.additionalContext, new RegExp(second));
  assert.match(output.hookSpecificOutput.additionalContext, /Ask the user to choose one/);
});

test("session start uses a session-bound active work item", () => {
  const { root, work } = fixture();
  fs.writeFileSync(path.join(root, `.journal/work/${work}/work.md`), "---\nid: wi_test\ntitle: First Work\nstatus: active\n---\n");
  const second = "2026-07-02-01-second-work";
  writeWork(root, second, "---\nid: wi_second\ntitle: Second Work\nstatus: active\n---\n");
  const crypto = require("node:crypto");
  const session = "session-a";
  const hash = crypto.createHash("sha256").update(session).digest("hex");
  fs.mkdirSync(path.join(root, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(root, "sessions", `${hash}.json`), JSON.stringify({
    schemaVersion: 1,
    sessionHash: hash,
    activeWorkName: second,
    updatedAt: "2026-08-14T00:00:00.000Z",
  }));

  const output = run({ cwd: root, hook_event_name: "SessionStart", session_id: session });

  assert.match(output.hookSpecificOutput.additionalContext, new RegExp(`Session-bound active work: ${second}`));
  assert.doesNotMatch(output.hookSpecificOutput.additionalContext, /Multiple active work items/);
});

test("session start pulls before loading active work when standalone auto-sync is configured", () => {
  const { root } = fixture();
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({ sync: { enabled: true, mode: "standalone", auto: true } }));
  let args = [];
  const output = handle(
    { cwd: root, hook_event_name: "SessionStart" },
    { journalRunner: (_command, nextArgs) => { args = nextArgs; return { status: 0, stdout: "ok" }; } },
  );
  assert.deepEqual(args, ["pull", "--auto"]);
  assert.match(output.hookSpecificOutput.additionalContext, /pull completed/i);
});

test("session start repeats a cached package update notice until the CLI is current", () => {
  const { root } = fixture();
  let result = {
    enabled: true,
    cliVersion: "1.0.0",
    latestVersion: "1.1.0",
    updateAvailable: true,
    projectUpdateAvailable: false,
  };
  const updateRunner = (_command, args) => {
    assert.deepEqual(args, ["update", "check", "--passive", "--json"]);
    return { status: 0, stdout: JSON.stringify(result) };
  };

  const first = handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: {} });
  const second = handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: {} });
  assert.match(first.hookSpecificOutput.additionalContext, /djournal 1\.1\.0 is available/);
  assert.match(second.hookSpecificOutput.additionalContext, /djournal 1\.1\.0 is available/);

  result = { ...result, cliVersion: "1.1.0", updateAvailable: false };
  const current = handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: {} });
  assert.doesNotMatch(current.hookSpecificOutput.additionalContext, /is available/);
});

test("session start repeats a project asset notice until djournal upgrade catches up", () => {
  const { root } = fixture();
  let projectVersion = "1.0.0";
  const updateRunner = () => ({
    status: 0,
    stdout: JSON.stringify({
      enabled: true,
      cliVersion: "1.1.0",
      projectVersion,
      updateAvailable: false,
      projectUpdateAvailable: projectVersion === "1.0.0",
    }),
  });
  for (let index = 0; index < 2; index++) {
    const output = handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: {} });
    assert.match(output.hookSpecificOutput.additionalContext, /assets 1\.0\.0; CLI 1\.1\.0/);
  }
  projectVersion = "1.1.0";
  const current = handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: {} });
  assert.doesNotMatch(current.hookSpecificOutput.additionalContext, /project uses djournal assets/i);
});

test("session start checks updates after automatic pull and fails silently", () => {
  const { root } = fixture();
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({ sync: { enabled: true, mode: "standalone", auto: true } }));
  const calls = [];
  handle(
    { cwd: root, hook_event_name: "SessionStart" },
    {
      env: {},
      journalRunner: () => { calls.push("pull"); return { status: 0, stdout: "ok" }; },
      updateRunner: () => { calls.push("update"); return { status: 1, stderr: "offline" }; },
    },
  );
  assert.deepEqual(calls, ["pull", "update"]);
});

test("session start honors update notification opt-outs", () => {
  const { root } = fixture();
  let calls = 0;
  const updateRunner = () => { calls += 1; return { status: 0, stdout: "{}" }; };
  handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: { NO_UPDATE_NOTIFIER: "1" } });
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({ updates: { enabled: false } }));
  handle({ cwd: root, hook_event_name: "SessionStart" }, { updateRunner, env: {} });
  assert.equal(calls, 0);
});

test("prompt submit preserves explicit opt-out", () => {
  const { root } = fixture();
  const output = run({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: "journal: off fix this" });
  assert.match(output.hookSpecificOutput.additionalContext, /opt-out/);
  assert.match(output.hookSpecificOutput.additionalContext, /Do not load journal-\* skills/);
  assert.match(output.hookSpecificOutput.additionalContext, /names a journal skill exactly/);
});

test("prompt submit honors the opt-out only at the start of a line", () => {
  const { root } = fixture();
  const context = (prompt) => run({ cwd: root, hook_event_name: "UserPromptSubmit", prompt }).hookSpecificOutput.additionalContext;
  for (const prompt of ["journal: off resume", "  Journal : OFF fix this", "Fix the hook.\njournal: off"]) {
    assert.match(context(prompt), /Journal opt-out applies/, prompt);
  }
  for (const prompt of [
    "I pasted this:\nTightened the journal: off opt-out and merged it.",
    "why does journal: off still load skills?",
    "journal: offline mode",
  ]) {
    assert.doesNotMatch(context(prompt), /Journal opt-out applies/, prompt);
  }
});

test("explicit journal sync prompts pull before agent handling while negated prompts do not", () => {
  const { root } = fixture();
  let calls = 0;
  let args = [];
  const requested = handle(
    { cwd: root, hook_event_name: "UserPromptSubmit", prompt: "Please sync the journal now." },
    { journalRunner: (_command, nextArgs) => { calls += 1; args = nextArgs; return { status: 0, stdout: "ok" }; } },
  );
  assert.deepEqual(args, ["pull"]);
  assert.match(requested.hookSpecificOutput.additionalContext, /was pulled/);

  handle(
    { cwd: root, hook_event_name: "UserPromptSubmit", prompt: "Do not sync the journal." },
    { journalRunner: () => { calls += 1; return { status: 0, stdout: "ok" }; } },
  );
  assert.equal(calls, 1);
});

test("stop requests one pass when the marker is absent", () => {
  const { root } = fixture();
  const output = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: "Done", stop_hook_active: false });
  assert.equal(output.decision, "block");
});

test("active stop guard always permits stopping", () => {
  const { root } = fixture();
  const output = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: "Done", stop_hook_active: true });
  assert.deepEqual(output, {});
});

test("not-needed and off markers permit stopping", () => {
  const { root } = fixture();
  for (const status of ["not-needed", "off"]) {
    const output = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: ${status} -->` });
    assert.deepEqual(output, {});
  }
});

test("closed marker requires an existing spine entry", () => {
  const { root, entry } = fixture();
  const valid = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${entry} -->` });
  assert.deepEqual(valid, {});
  const compatible = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${entry.slice(".journal/".length)} -->` });
  assert.deepEqual(compatible, {});
  const invalid = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: "Done\n<!-- journal-status: closed .journal/work/missing.md -->" });
  assert.equal(invalid.decision, "block");
});

test("closed marker validates global store without repo-local projection", () => {
  const { root, entry, work } = fixture();
  const store = makeTempDir("journal-hook-store-");
  const globalEntry = path.join(store, entry);
  fs.rmSync(path.join(root, ".journal"), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(globalEntry), { recursive: true });
  fs.writeFileSync(path.join(store, ".journal/state.json"), JSON.stringify({ active_work_name: work }));
  fs.writeFileSync(path.join(store, ".journal/work", work, "work.md"), "---\nid: wi_test\n---\n");
  fs.writeFileSync(globalEntry, "---\nid: ent_test\nentryType: implementation\n---\n");
  fs.writeFileSync(path.join(root, ".djournal.json"), JSON.stringify({
    schemaVersion: 1,
    projectKey: "test",
    journalStore: store,
  }));

  const output = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${entry} -->` });
  assert.deepEqual(output, {});
  const compatible = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${entry.slice(".journal/".length)} -->` });
  assert.deepEqual(compatible, {});
});

test("closed team-shared work does not auto-sync without standalone config", () => {
  const { root, entry, work } = fixture();
  fs.writeFileSync(path.join(root, `.journal/work/${work}/work.md`), "---\nid: wi_test\nvisibility: team_shared\n---\n");
  let called = false;
  const output = handle(
    { cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${entry} -->` },
    { syncRunner: () => { called = true; return { status: 0, stdout: "" }; } },
  );
  assert.deepEqual(output, {});
  assert.equal(called, false);
});

test("closed team-shared work auto-syncs when standalone config enables auto", () => {
  const { root, entry, work } = fixture();
  fs.writeFileSync(path.join(root, `.journal/work/${work}/work.md`), "---\nid: wi_test\nvisibility: team_shared\n---\n");
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({ sync: { enabled: true, mode: "standalone", auto: true } }));
  let called = false;
  const output = handle(
    { cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${entry} -->` },
    { syncRunner: () => { called = true; return { status: 0, stdout: "ok" }; } },
  );
  assert.equal(called, true);
  assert.match(output.hookSpecificOutput.additionalContext, /synchronized/);
});

test("closed marker work owns auto-sync when active work differs", () => {
  const { root, work: active } = fixture();
  const closed = "2026-07-02-01-closed-work";
  const closedEntry = writeWork(root, closed, "---\nid: wi_closed\nvisibility: team_shared\n---\n");
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({ sync: { enabled: true, mode: "standalone", auto: true } }));
  let args = [];
  const output = handle(
    { cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${closedEntry} -->` },
    { syncRunner: (_command, nextArgs) => { args = nextArgs; return { status: 0, stdout: "ok" }; } },
  );

  assert.equal(active, "2026-07-01-01-test-work");
  assert.deepEqual(args, ["sync", "--auto", "--work", closed]);
  assert.match(output.hookSpecificOutput.additionalContext, /synchronized/);
});

test("unshared closed work does not auto-sync even when active work is shared", () => {
  const { root, work: active } = fixture();
  const closed = "2026-07-02-01-unshared-work";
  const closedEntry = writeWork(root, closed);
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({
    sync: { enabled: true, mode: "standalone", auto: true },
    sharing: { sharedWorkItems: { [active]: { sharedAt: "2026-07-01T00:00:00.000Z", sharedBy: "test@local" } } },
  }));
  let called = false;
  const output = handle(
    { cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${closedEntry} -->` },
    { syncRunner: () => { called = true; return { status: 0, stdout: "ok" }; } },
  );

  assert.deepEqual(output, {});
  assert.equal(called, false);
});

test("global closed marker work owns auto-sync when active work differs", () => {
  const { root } = fixture();
  const store = makeTempDir("journal-hook-store-");
  const active = "2026-07-01-01-active-work";
  const closed = "2026-07-02-01-closed-work";
  const closedEntry = `.journal/work/${closed}/journal/2026-07-01-01-test.md`;
  fs.rmSync(path.join(root, ".journal"), { recursive: true, force: true });
  fs.mkdirSync(path.join(store, ".journal/work", active), { recursive: true });
  fs.writeFileSync(path.join(store, ".journal/state.json"), JSON.stringify({ active_work_name: active }));
  fs.writeFileSync(path.join(store, ".journal/work", active, "work.md"), "---\nid: wi_active\n---\n");
  fs.mkdirSync(path.dirname(path.join(store, closedEntry)), { recursive: true });
  fs.writeFileSync(path.join(store, ".journal/work", closed, "work.md"), "---\nid: wi_closed\n---\n");
  fs.writeFileSync(path.join(store, closedEntry), "---\nid: ent_test\nentryType: implementation\n---\n");
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({
    sync: { enabled: true, mode: "standalone", auto: true },
    sharing: { sharedWorkItems: { [closed]: { sharedAt: "2026-07-01T00:00:00.000Z", sharedBy: "test@local" } } },
  }));
  fs.writeFileSync(path.join(root, ".djournal.json"), JSON.stringify({
    schemaVersion: 1,
    projectKey: "test",
    journalStore: store,
  }));
  let args = [];
  const output = handle(
    { cwd: root, hook_event_name: "Stop", last_assistant_message: `Done\n<!-- journal-status: closed ${closedEntry} -->` },
    { syncRunner: (_command, nextArgs) => { args = nextArgs; return { status: 0, stdout: "ok" }; } },
  );

  assert.deepEqual(args, ["sync", "--auto", "--work", closed]);
  assert.match(output.hookSpecificOutput.additionalContext, /synchronized/);
});

test("status marker must be the final response content", () => {
  const { root } = fixture();
  const output = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: "<!-- journal-status: not-needed -->\nMore text" });
  assert.equal(output.decision, "block");
});

test("absent journal installation fails open", () => {
  const root = makeTempDir("journal-hook-empty-");
  const output = run({ cwd: root, hook_event_name: "Stop", last_assistant_message: "Done" });
  assert.deepEqual(output, {});
});

function globalFixture() {
  const fixtureValue = fixture();
  const store = makeTempDir("journal-hook-store-");
  fs.mkdirSync(path.join(store, ".journal"), { recursive: true });
  fs.writeFileSync(path.join(fixtureValue.root, ".djournal.json"), JSON.stringify({ schemaVersion: 1, projectKey: "test", journalStore: store }));
  return { ...fixtureValue, store };
}

function recallEntry(name, match, extra = {}) {
  return {
    path: `.journal/work/w/journal/${name}.md`,
    title: `Title ${name}`,
    summary: `Summary for ${name}`,
    entryType: "decision",
    createdAt: "2026-07-01T00:00:00.000Z",
    score: 100,
    match,
    ...extra,
  };
}

function recallRunner(entries, calls = []) {
  return (command, args) => {
    calls.push([command, ...args]);
    return { status: 0, stdout: JSON.stringify({ entries }) };
  };
}

const glancePrompt = "How does webhook retry backoff work?";

test("prompt submit appends a gated recall glance after the workflow reminder", () => {
  const { root } = fixture();
  const calls = [];
  const entries = [
    recallEntry("relevant", { webhook: ["title"], retry: ["summary", "body"] }),
    recallEntry("body-only", { webhook: ["body"], retry: ["body"], backoff: ["body"] }),
    recallEntry("single-term", { webhook: ["title", "summary"] }),
    recallEntry("weak", { webhooks: ["title"], retries: ["body"] }, { score: 10 }),
  ];
  const output = handle({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: glancePrompt }, { recallRunner: recallRunner(entries, calls), env: {} });
  const message = output.hookSpecificOutput.additionalContext;
  assert.match(message, /^Classify this request/);
  assert.match(message, /Recall glance: journal entries that share terms with this prompt/);
  assert.match(message, /when unsure, open it/);
  assert.match(message, /points at outside material/);
  assert.doesNotMatch(message, /otherwise ignore this list/);
  assert.match(message, /- decision · 2026-07-01 · Title relevant — Summary for relevant \[matched: webhook, retry\] · \.journal\/work\/w\/journal\/relevant\.md/);
  assert.doesNotMatch(message, /body-only|single-term|weak/);
  assert.deepEqual(calls[0], ["journal", "recall", "search", "webhook retry backoff work", "--kind", "entry", "--limit", "10", "--json"]);
});

test("recall glance tags pending backfilled entries as unverified", () => {
  const { root } = fixture();
  const entries = [
    recallEntry("pending", { webhook: ["title"], retry: ["summary"] }, { backfillState: "pending", entryType: "implementation" }),
    recallEntry("complete", { webhook: ["title"], retry: ["summary"] }, { backfillState: "complete" }),
  ];
  const output = handle({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: glancePrompt }, { recallRunner: recallRunner(entries), env: {} });
  const message = output.hookSpecificOutput.additionalContext;
  assert.match(message, /- backfill, gaps pending · implementation · 2026-07-01 · Title pending/);
  assert.match(message, /- decision · 2026-07-01 · Title complete/);
});

test("recall glance skips short, command, opted-out, disabled, and failed prompts", () => {
  const { root, store } = globalFixture();
  let calls = 0;
  const runner = () => { calls += 1; return { status: 0, stdout: JSON.stringify({ entries: [recallEntry("x", { webhook: ["title"], retry: ["title"] })] }) }; };
  const prompt = (text, env = {}) => handle({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: text }, { recallRunner: runner, env }).hookSpecificOutput.additionalContext;

  assert.doesNotMatch(prompt("ok thanks"), /Recall glance/);
  assert.doesNotMatch(prompt("/journal-recall webhook retry"), /Recall glance/);
  assert.doesNotMatch(prompt("journal: off webhook retry"), /Recall glance/);
  assert.doesNotMatch(prompt(glancePrompt, { DJOURNAL_RECALL_GLANCE: "0" }), /Recall glance/);
  assert.equal(calls, 0);

  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ recall: { glance: { enabled: false } } }));
  assert.doesNotMatch(prompt(glancePrompt), /Recall glance/);
  assert.equal(calls, 0);
  fs.rmSync(path.join(store, "config.json"));

  for (const failure of [{ status: 1, stdout: "" }, { status: 0, stdout: "not json" }, { error: new Error("ETIMEDOUT") }]) {
    const output = handle({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: glancePrompt }, { recallRunner: () => failure, env: {} });
    assert.match(output.hookSpecificOutput.additionalContext, /^Classify this request/);
    assert.doesNotMatch(output.hookSpecificOutput.additionalContext, /Recall glance/);
  }
});

test("recall glance does not repeat candidates within a session", () => {
  const { root, store } = globalFixture();
  const entries = [
    recallEntry("first", { webhook: ["title"], retry: ["title"] }),
    recallEntry("second", { webhook: ["summary"], retry: ["summary"] }),
  ];
  const submit = (sessionId, list = entries) => handle(
    { cwd: root, hook_event_name: "UserPromptSubmit", prompt: glancePrompt, session_id: sessionId },
    { recallRunner: recallRunner(list), env: {} },
  ).hookSpecificOutput.additionalContext;

  assert.match(submit("session-a"), /first[\s\S]*second/);
  assert.doesNotMatch(submit("session-a"), /Recall glance/);
  const third = recallEntry("third", { webhook: ["title"], backoff: ["title"] });
  const next = submit("session-a", [...entries, third]);
  assert.match(next, /third/);
  assert.doesNotMatch(next, /first|second/);
  assert.match(submit("session-b"), /first/);

  const seenFiles = fs.readdirSync(path.join(store, "cache/recall/glance"));
  assert.equal(seenFiles.length, 2);
  assert.ok(!fs.existsSync(path.join(root, ".journal/cache")));
});

test("recall glance maps prefix and fuzzy document terms back to prompt terms", () => {
  const { glanceCandidates, glanceTerms } = require("../.agents/adapters/shared/journal-hook.js");
  assert.deepEqual(glanceTerms("Please explain why the journal-recall skill uses the cache?"), ["explain", "journal-recall", "skill", "uses", "cache"]);
  const terms = ["conflicts", "sync"];
  const kept = glanceCandidates([
    recallEntry("fuzzy", { conflict: ["summary"], "`synchronization`": ["body"] }),
    recallEntry("unrelated", { conflict: ["summary"], other: ["title"] }),
  ], terms);
  assert.deepEqual(kept.map((entry) => entry.title), ["Title fuzzy"]);
});

test("recall glance line omits the matched tag when no prompt term matched", () => {
  const { glanceLine } = require("../.agents/adapters/shared/journal-hook.js");
  const entry = recallEntry("plain", { other: ["title"] });
  assert.doesNotMatch(glanceLine(entry, ["webhook"]), /\[matched:/);
  assert.doesNotMatch(glanceLine(entry), /\[matched:/);
});

test("recall glance is suppressed under the test runner without an injected runner", () => {
  const { root } = fixture();
  const output = handle({ cwd: root, hook_event_name: "UserPromptSubmit", prompt: glancePrompt });
  assert.doesNotMatch(output.hookSpecificOutput.additionalContext, /Recall glance/);
});
