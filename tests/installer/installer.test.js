"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("../helpers/temp");
const test = require("node:test");
const semver = require("semver");
const { spawnSync } = require("node:child_process");

const sourceRoot = path.resolve(__dirname, "../..");
const sourceVersion = JSON.parse(fs.readFileSync(path.join(sourceRoot, "package.json"), "utf8")).version;
const newerVersion = semver.inc(sourceVersion, "minor");
const olderVersion = semver.minVersion(`<${sourceVersion}`)?.version;
const djournalHome = makeTempDir("djournal-home-");
process.env.DJOURNAL_HOME = djournalHome;
const { launchUpdateRefresh, parseArgs, print } = require("../../bin/journal.js");
const {
  InstallerError,
  MANIFEST_PATH,
  PROJECT_MARKER_PATH,
  checkUpdates,
  configure,
  detectHarnesses,
  doctor,
  install,
  bindWork,
  listWork,
  loadManifest,
  pull,
  selectHarnesses,
  share,
  sourceInventory,
  sync,
  status,
  uninstall,
  upgrade,
} = require("../../lib/installer/index.js");
const { writeCache } = require("../../lib/update-checker.js");
const {
  BEGIN,
  END,
  LEGACY_BEGIN,
  LEGACY_END,
  managedBlockBody,
  mergeHookConfig,
  removeHookConfig,
  removeManagedBlock,
  removePermissionsConfig,
  upsertManagedBlock,
} = require("../../lib/installer/merge.js");

function target() {
  return makeTempDir("journal-installer-");
}

function read(root, relative) {
  return fs.readFileSync(path.join(root, relative), "utf8");
}

function json(root, relative) {
  return JSON.parse(read(root, relative));
}

function count(text, value) {
  return text.split(value).length - 1;
}

test("installed hooks execute inside ES module projects without changing the host module type", async () => {
  const root = target();
  const hostPackage = '{"type":"module"}\n';
  fs.writeFileSync(path.join(root, "package.json"), hostPackage);
  await install({ target: root, sourceRoot, harnesses: ["claude-code", "codex", "pi"], interactive: false });
  for (const harness of ["claude-code", "codex"]) {
    for (const event of ["SessionStart", "UserPromptSubmit", "Stop"]) {
      const result = spawnSync(process.execPath, [path.join(root, ".agents/adapters/shared/journal-hook.js"), "--harness", harness], {
        cwd: root,
        input: JSON.stringify({ cwd: root, hook_event_name: event, prompt: "hello", last_assistant_message: "Done. <!-- journal-status: not-needed -->" }),
        encoding: "utf8",
        env: { ...process.env, NO_UPDATE_NOTIFIER: "1" },
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotThrow(() => JSON.parse(result.stdout));
      if (event === "SessionStart") assert.match(result.stdout, /Follow AGENTS.md/);
    }
  }
  fs.writeFileSync(path.join(root, "host.js"), `
import { registerPiAdapter } from './.agents/adapters/pi/journal-hook.js';
import assert from 'node:assert/strict';
const events = [];
registerPiAdapter({ on: (name) => events.push(name) });
assert.ok(events.includes('session_start'));
assert.equal(typeof require, 'undefined');
`);
  const pi = spawnSync(process.execPath, ["host.js"], { cwd: root, encoding: "utf8" });
  assert.ifError(pi.error);
  assert.equal(pi.status, 0, pi.stderr);
  assert.equal(read(root, "package.json"), hostPackage);
});

test("upgrade adds the CommonJS boundary to legacy installs and respects dry runs", async () => {
  const root = target();
  await install({ target: root, sourceRoot, harnesses: ["claude-code"], interactive: false });
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}\n');
  fs.rmSync(path.join(root, ".agents/package.json"));
  const manifest = json(root, MANIFEST_PATH);
  manifest.files = manifest.files.filter((record) => record.path !== ".agents/package.json");
  fs.writeFileSync(path.join(root, MANIFEST_PATH), JSON.stringify(manifest));
  const preview = await upgrade({ target: root, sourceRoot, dryRun: true });
  assert.ok(preview.operations.includes(".agents/package.json"));
  assert.equal(fs.existsSync(path.join(root, ".agents/package.json")), false);
  await upgrade({ target: root, sourceRoot });
  assert.equal(json(root, ".agents/package.json").type, "commonjs");
  assert.ok(loadManifest(root).files.some((record) => record.path === ".agents/package.json" && record.created));
  const run = spawnSync(process.execPath, [path.join(root, ".agents/adapters/shared/journal-hook.js")], {
    cwd: root, input: JSON.stringify({ cwd: root, hook_event_name: "SessionStart" }), encoding: "utf8",
    env: { ...process.env, NO_UPDATE_NOTIFIER: "1" },
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
});

test("CommonJS boundary follows ownership rules for conflicts and uninstall", async () => {
  const root = target();
  const boundary = path.join(root, ".agents/package.json");
  fs.mkdirSync(path.dirname(boundary), { recursive: true });
  fs.writeFileSync(boundary, '{"type":"module"}\n');
  await assert.rejects(install({ target: root, sourceRoot, harnesses: ["claude-code"], interactive: false }), /destination already exists/);
  assert.equal(json(root, ".agents/package.json").type, "module");
  fs.writeFileSync(boundary, read(sourceRoot, ".agents/package.json"));
  await install({ target: root, sourceRoot, harnesses: ["claude-code"], interactive: false });
  await uninstall({ target: root, all: true });
  assert.equal(fs.existsSync(boundary), true);

  const owned = target();
  await install({ target: owned, sourceRoot, harnesses: ["claude-code", "codex"], interactive: false });
  await uninstall({ target: owned, harnesses: ["claude-code"] });
  assert.equal(fs.existsSync(path.join(owned, ".agents/package.json")), true);
  await uninstall({ target: owned, all: true });
  assert.equal(fs.existsSync(path.join(owned, ".agents/package.json")), false);

  const modified = target();
  await install({ target: modified, sourceRoot, harnesses: ["claude-code"], interactive: false });
  fs.writeFileSync(path.join(modified, ".agents/package.json"), '{"type":"module"}\n');
  await assert.rejects(upgrade({ target: modified, sourceRoot }), /modified installed asset/);
  await uninstall({ target: modified, all: true });
  assert.equal(json(modified, ".agents/package.json").type, "module");
});

function legacySkillSource() {
  const legacy = target();
  for (const relative of [...sourceInventory(sourceRoot), "AGENTS.md", "package.json", ".claude/settings.json"]) {
    let content = read(sourceRoot, relative);
    const destination = relative.replace(/^\.agents\/skills\/(journal-[^/]+)\//, (_match, name) => {
      const old = name === "journal-workflow" ? name : name === "journal-entry" ? "journal" : name.slice("journal-".length);
      content = content.replace(`name: ${name}\n`, `name: ${old}\n`).replaceAll(`$${name}`, `$${old}`);
      return `.agents/skills/${old}/`;
    });
    fs.mkdirSync(path.dirname(path.join(legacy, destination)), { recursive: true });
    fs.writeFileSync(path.join(legacy, destination), content);
  }
  return legacy;
}

test("managed Markdown blocks update and remove without replacing surrounding text", () => {
  const original = "# Existing\n\nKeep this.\n";
  const installed = upsertManagedBlock(original, "Journal v1");
  assert.match(installed, /Keep this/);
  assert.equal(count(installed, BEGIN), 1);
  const updated = upsertManagedBlock(installed, "Journal v2");
  assert.doesNotMatch(updated, /Journal v1/);
  assert.match(updated, /Journal v2/);
  assert.equal(removeManagedBlock(updated).text, original);
});

test("legacy managed Markdown blocks migrate without duplicating surrounding content", () => {
  const original = "# Existing\n\nKeep this.\n";
  const legacy = `${original}\n${LEGACY_BEGIN}\nLegacy instructions\n${LEGACY_END}\n`;
  const migrated = upsertManagedBlock(legacy, "djournal instructions");
  assert.equal(count(migrated, BEGIN), 1);
  assert.equal(count(migrated, LEGACY_BEGIN), 0);
  assert.match(migrated, /Keep this/);
  assert.equal(removeManagedBlock(migrated).text, original);
});

test("hook fragments merge idempotently and remove only injected groups", () => {
  const existing = { permissions: { defaultMode: "ask" }, hooks: { Stop: [{ hooks: [{ type: "command", command: "user-check" }] }] } };
  const fragment = { hooks: { Stop: [{ hooks: [{ type: "command", command: "journal-check" }] }], SessionStart: [{ hooks: [{ type: "command", command: "journal-start" }] }] } };
  const first = mergeHookConfig(existing, fragment);
  const second = mergeHookConfig(first.value, fragment);
  assert.equal(first.value.hooks.Stop.length, 2);
  assert.deepEqual(second.injected, {});
  const removed = removeHookConfig(first.value, first.injected);
  assert.deepEqual(removed.conflicts, []);
  assert.deepEqual(removed.value, existing);
});

test("pre-existing equivalent hook groups are not claimed or rewritten", async () => {
  const root = target();
  fs.mkdirSync(path.join(root, ".codex"));
  const sourceFragment = JSON.parse(fs.readFileSync(path.join(sourceRoot, ".codex/hooks.json"), "utf8"));
  const original = `${JSON.stringify({ custom: true, ...sourceFragment })}\n`;
  fs.writeFileSync(path.join(root, ".codex/hooks.json"), original);
  await install({ sourceRoot, target: root, harnesses: ["codex"], interactive: false });
  assert.equal(read(root, ".codex/hooks.json"), original);
  const record = loadManifest(root).files.find((item) => item.path === ".codex/hooks.json");
  assert.deepEqual(record.injected, {});
  uninstall({ target: root });
  assert.deepEqual(json(root, ".codex/hooks.json"), JSON.parse(original));
});

test("CLI parsing accepts multi-harness and lifecycle flags", () => {
  const options = parseArgs(["install", "--target", "/tmp/example", "--harness", "codex,claude", "--dry-run", "--yes"]);
  assert.deepEqual(options.harnesses, ["codex", "claude"]);
  assert.equal(options.dryRun, true);
  assert.equal(options.interactive, false);
  assert.throws(() => parseArgs(["install", "--all", "--harness", "codex"]), /either --all or --harness/);
});

test("CLI parsing accepts share, pull, and sync work selection", () => {
  const shareOptions = parseArgs(["share", "--target", "/tmp/example", "--work", "2026-07-01-01-demo", "--dry-run", "--json"]);
  assert.equal(shareOptions.command, "share");
  assert.equal(shareOptions.work, "2026-07-01-01-demo");
  assert.equal(shareOptions.dryRun, true);
  assert.equal(shareOptions.json, true);

  const syncOptions = parseArgs(["sync", "--target=/tmp/example", "--work=2026-07-01-01-demo", "--auto"]);
  assert.equal(syncOptions.command, "sync");
  assert.equal(syncOptions.work, "2026-07-01-01-demo");
  assert.equal(syncOptions.auto, true);

  const pullOptions = parseArgs(["pull", "--target=/tmp/example", "--work=2026-07-01-01-demo", "--dry-run"]);
  assert.equal(pullOptions.command, "pull");
  assert.equal(pullOptions.work, "2026-07-01-01-demo");
  assert.equal(pullOptions.dryRun, true);

  const workListOptions = parseArgs(["work", "list", "--target=/tmp/example", "--active", "--json"]);
  assert.equal(workListOptions.command, "work");
  assert.equal(workListOptions.subcommand, "list");
  assert.equal(workListOptions.active, true);
  assert.equal(workListOptions.json, true);

  const workBindOptions = parseArgs(["work", "bind", "2026-07-01-01-demo", "--session", "session-a", "--dry-run"]);
  assert.equal(workBindOptions.command, "work");
  assert.equal(workBindOptions.subcommand, "bind");
  assert.equal(workBindOptions.work, "2026-07-01-01-demo");
  assert.equal(workBindOptions.session, "session-a");
  assert.equal(workBindOptions.dryRun, true);

  const allShareOptions = parseArgs(["share", "--target", "/tmp/example", "--all"]);
  assert.equal(allShareOptions.all, true);
  assert.throws(() => parseArgs(["share", "--all", "--work", "2026-07-01-01-demo"]), /either --all or --work/);
  assert.throws(() => parseArgs(["sync", "--all"]), /not supported for sync/);
  assert.throws(() => parseArgs(["pull", "--all"]), /not supported for pull/);
  assert.throws(() => parseArgs(["work", "bind"]), /requires a work slug/);
  assert.throws(() => parseArgs(["status", "--active"]), /only supported for work list/);
});

test("CLI parsing accepts recall index, search, filters, and cache controls", () => {
  const searchOptions = parseArgs([
    "recall", "search", "persistent cache", "--target=/tmp/example", "--work", "2026-07-01-01-demo",
    "--type=research,plan", "--kind", "entry", "--status=active", "--visibility", "local_only", "--limit", "5", "--no-cache", "--json",
  ]);
  assert.equal(searchOptions.command, "recall");
  assert.equal(searchOptions.subcommand, "search");
  assert.equal(searchOptions.query, "persistent cache");
  assert.equal(searchOptions.limit, 5);
  assert.equal(searchOptions.noCache, true);
  assert.equal(searchOptions.json, true);

  const indexOptions = parseArgs(["recall", "index", "--target", "/tmp/example", "--rebuild"]);
  assert.equal(indexOptions.subcommand, "index");
  assert.equal(indexOptions.rebuild, true);
  assert.throws(() => parseArgs(["recall", "search"]), /requires a query/);
  assert.throws(() => parseArgs(["recall", "search", "query", "--limit", "0"]), /integer from 1 to 100/);
  assert.throws(() => parseArgs(["recall", "search", "query", "--rebuild"]), /only supported for recall index/);
  assert.throws(() => parseArgs(["recall", "index", "--type", "research"]), /only supported for recall search/);
});

test("CLI parsing and detached refresh support update checks", () => {
  const options = parseArgs(["update", "check", "--target=/tmp/example", "--passive", "--json"]);
  assert.equal(options.command, "update");
  assert.equal(options.subcommand, "check");
  assert.equal(options.passive, true);
  assert.equal(options.json, true);
  assert.throws(() => parseArgs(["update"]), /requires the check subcommand/);

  let invocation;
  let unref = false;
  const started = launchUpdateRefresh(options, (command, args, spawnOptions) => {
    invocation = { command, args, spawnOptions };
    return { unref: () => { unref = true; } };
  });
  assert.equal(started, true);
  assert.equal(invocation.command, process.execPath);
  assert.deepEqual(invocation.args.slice(1, 5), ["update", "check", "--refresh-cache", "--json"]);
  assert.equal(invocation.spawnOptions.detached, true);
  assert.equal(unref, true);
});

test("CLI human output prints sync file paths", () => {
  const writes = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  try {
    print({
      action: "sync",
      target: "/tmp/example",
      files: [
        ".journal/work/2026-07-01-01-demo/work.md",
        ".journal/work/2026-07-01-01-demo/journal/2026-07-01-01-demo.md",
      ],
    });
  } finally {
    process.stdout.write = originalWrite;
  }

  assert.equal(writes.join(""), [
    "sync: /tmp/example",
    ".journal/work/2026-07-01-01-demo/work.md",
    ".journal/work/2026-07-01-01-demo/journal/2026-07-01-01-demo.md",
    "",
  ].join("\n"));
});

test("CLI human output describes package and project updates", () => {
  const writes = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  try {
    print({
      action: "update-check",
      cliVersion: "1.0.0",
      projectVersion: "0.9.0",
      latestVersion: "1.1.0",
      updateAvailable: true,
      projectUpdateAvailable: true,
      checkedAt: "2026-07-28T12:00:00.000Z",
    });
  } finally {
    process.stdout.write = originalWrite;
  }
  const output = writes.join("");
  assert.match(output, /update available: 1\.0\.0 -> 1\.1\.0/);
  assert.match(output, /project upgrade available: 0\.9\.0 -> 1\.0\.0/);
});

test("explicit and passive update checks share cached registry state", async () => {
  const root = target();
  const cacheFile = path.join(root, "cache/update-check.json");
  let fetches = 0;
  const fetched = await checkUpdates({
    target: root,
    sourceRoot,
    cacheFile,
    now: Date.parse("2026-07-28T12:00:00.000Z"),
    fetchImpl: async () => {
      fetches += 1;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ "dist-tags": { latest: newerVersion } }),
      };
    },
  });
  assert.equal(fetched.cliVersion, sourceVersion);
  assert.equal(fetched.latestVersion, newerVersion);
  assert.equal(fetched.updateAvailable, true);
  assert.equal(fetched.refreshed, true);

  const cached = await checkUpdates({
    target: root,
    sourceRoot,
    cacheFile,
    passive: true,
    allowTest: true,
    env: {},
    now: Date.parse("2026-07-28T13:00:00.000Z"),
  });
  assert.equal(cached.updateAvailable, true);
  assert.equal(cached.refreshNeeded, false);
  assert.equal(fetches, 1);
});

test("share --all marks every canonical work item and preserves existing records", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "demo-all");
  const slugs = ["2026-07-01-01-first", "2026-07-02-01-second"];
  for (const slug of slugs) {
    fs.mkdirSync(path.join(store, ".journal/work", slug), { recursive: true });
    fs.writeFileSync(path.join(store, ".journal/work", slug, "work.md"), `---\nid: wi_${slug}\n---\n`);
  }
  fs.mkdirSync(path.join(store, ".journal/work/not-a-work-item"), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "demo-all", journalStore: store }));
  const existing = { sharedAt: "2026-07-01T00:00:00.000Z", sharedBy: "original@local" };
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({
    sync: { enabled: false, mode: "standalone", path: root },
    sharing: { sharedWorkItems: { [slugs[0]]: existing } },
  }));

  const result = share({ target: root, all: true });

  assert.equal(result.changed, true);
  assert.deepEqual(result.workItems.map((item) => item.work), slugs);
  assert.deepEqual(result.workItems.map((item) => item.changed), [false, true]);
  const shared = json(store, "config.json").sharing.sharedWorkItems;
  assert.deepEqual(shared[slugs[0]], existing);
  assert.equal(typeof shared[slugs[1]].sharedAt, "string");
  assert.equal(shared["not-a-work-item"], undefined);

  const repeated = share({ target: root, all: true });
  assert.equal(repeated.changed, false);
  assert.deepEqual(repeated.workItems.map((item) => item.changed), [false, false]);

  const dryRunSlug = "2026-07-03-01-dry-run";
  fs.mkdirSync(path.join(store, ".journal/work", dryRunSlug), { recursive: true });
  fs.writeFileSync(path.join(store, ".journal/work", dryRunSlug, "work.md"), `---\nid: wi_${dryRunSlug}\n---\n`);
  const dryRun = share({ target: root, all: true, dryRun: true });
  assert.equal(dryRun.changed, true);
  assert.equal(json(store, "config.json").sharing.sharedWorkItems[dryRunSlug], undefined);
});

test("work list reports selected and lifecycle-active work items", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "work-list");
  const first = "2026-07-01-01-first";
  const second = "2026-07-02-01-second";
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "work-list", journalStore: store }));
  fs.mkdirSync(path.join(store, ".journal/work", first), { recursive: true });
  fs.mkdirSync(path.join(store, ".journal/work", second), { recursive: true });
  fs.writeFileSync(path.join(store, ".journal/state.json"), JSON.stringify({ active_work_name: first }));
  fs.writeFileSync(path.join(store, ".journal/work", first, "work.md"), "---\nid: wi_first\ntitle: First\nstatus: active\nvisibility: local_only\n---\n");
  fs.writeFileSync(path.join(store, ".journal/work", second, "work.md"), "---\nid: wi_second\ntitle: Second\nstatus: paused\nvisibility: local_only\n---\n");

  const all = listWork({ target: root });
  assert.deepEqual(all.workItems.map((item) => item.slug), [first, second]);
  assert.equal(all.workItems[0].selected, true);

  const active = listWork({ target: root, active: true });
  assert.deepEqual(active.workItems.map((item) => item.slug), [first]);
});

test("work bind stores a session-specific active work item", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "work-bind");
  const slug = "2026-07-01-01-first";
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "work-bind", journalStore: store }));
  fs.mkdirSync(path.join(store, ".journal/work", slug), { recursive: true });
  fs.writeFileSync(path.join(store, ".journal/work", slug, "work.md"), "---\nid: wi_first\ntitle: First\nstatus: active\nvisibility: local_only\n---\n");

  const result = bindWork({ target: root, work: slug, session: "session-a" });

  assert.equal(result.work, slug);
  const binding = json(store, `sessions/${result.sessionHash}.json`);
  assert.equal(binding.activeWorkName, slug);
  assert.equal(binding.sessionHash, result.sessionHash);
});

test("global store config gates share projection and sync", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "demo");
  fs.mkdirSync(path.join(store, ".journal/work/2026-07-01-01-demo/journal"), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "demo", journalStore: store }));
  fs.writeFileSync(path.join(store, ".journal/state.json"), JSON.stringify({ active_work_name: "2026-07-01-01-demo" }));
  fs.writeFileSync(path.join(store, ".journal/work/2026-07-01-01-demo/work.md"), [
    "---",
    "id: wi_demo",
    "slug: 2026-07-01-01-demo",
    "title: Demo",
    "status: active",
    "visibility: local_only",
    "createdBy: test@local",
    "createdAt: \"2026-07-01T00:00:00.000Z\"",
    "updatedAt: \"2026-07-01T00:00:00.000Z\"",
    "---",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(store, ".journal/work/2026-07-01-01-demo/journal/2026-07-01-01-demo.md"), "# Demo\n");
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ sync: { enabled: false, mode: "colocated", path: root }, sharing: { sharedWorkItems: {} } }));

  const disabled = sync({ target: root });
  assert.equal(disabled.skipped, true);
  assert.equal(disabled.reason, "sync is not enabled");

  configure({ target: root, key: "sync.enabled", value: "true" });
  const unshared = sync({ target: root });
  assert.equal(unshared.skipped, true);
  assert.equal(unshared.reason, "work is not shared");

  const result = share({ target: root });
  assert.equal(result.changed, true);
  assert.equal(result.shared, true);
  assert.equal(json(store, "config.json").sharing.sharedWorkItems["2026-07-01-01-demo"].sharedBy.endsWith("@local") || json(store, "config.json").sharing.sharedWorkItems["2026-07-01-01-demo"].sharedBy.includes("@"), true);

  const projected = sync({ target: root });
  assert.equal(projected.skipped, undefined);
  assert.equal(fs.existsSync(path.join(root, ".journal/work/2026-07-01-01-demo/work.md")), true);
  assert.equal(fs.existsSync(path.join(root, ".journal/work/2026-07-01-01-demo/journal/2026-07-01-01-demo.md")), true);
});

test("pull hydrates remote-only work and later projection updates into the canonical store", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "pull-hydration");
  const slug = "2026-07-01-01-remote";
  fs.mkdirSync(path.join(root, ".journal/work", slug, "journal"), { recursive: true });
  fs.mkdirSync(path.join(store, ".journal"), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "pull-hydration", journalStore: store }));
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ sync: { enabled: true, mode: "colocated", path: root } }));
  fs.writeFileSync(path.join(root, ".journal/work", slug, "work.md"), "---\nid: wi_remote\n---\n");
  const entry = path.join(root, ".journal/work", slug, "journal/2026-07-01-01-entry.md");
  fs.writeFileSync(entry, "first\n");

  const initial = pull({ target: root });
  assert.deepEqual(initial.workItems, [slug]);
  assert.equal(read(store, `.journal/work/${slug}/journal/2026-07-01-01-entry.md`), "first\n");

  fs.writeFileSync(entry, "second\n");
  const updated = pull({ target: root });
  assert.equal(updated.conflicts.length, 0);
  assert.equal(read(store, `.journal/work/${slug}/journal/2026-07-01-01-entry.md`), "second\n");
});

test("pull preserves local edits and automatically merges non-overlapping concurrent edits", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "pull-merge");
  const slug = "2026-07-01-01-merge";
  const relative = `.journal/work/${slug}/journal/2026-07-01-01-entry.md`;
  fs.mkdirSync(path.join(root, path.dirname(relative)), { recursive: true });
  fs.mkdirSync(path.join(store, ".journal/work", slug, "journal"), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "pull-merge", journalStore: store }));
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ sync: { enabled: true, mode: "colocated", path: root } }));
  for (const base of [root, path.join(store)]) {
    const journal = base === root ? path.join(root, ".journal") : path.join(store, ".journal");
    fs.writeFileSync(path.join(journal, "work", slug, "work.md"), "---\nid: wi_merge\n---\n");
    fs.writeFileSync(path.join(journal, "work", slug, "journal/2026-07-01-01-entry.md"), "first\nmiddle\nlast\n");
  }
  pull({ target: root });

  fs.writeFileSync(path.join(store, relative), "local\nmiddle\nlast\n");
  fs.writeFileSync(path.join(root, relative), "first\nmiddle\nremote\n");
  const merged = pull({ target: root });

  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.files.find((file) => file.path === relative).status, "merged");
  assert.equal(read(store, relative), "local\nmiddle\nremote\n");
});

test("pull reports overlapping edits without changing canonical content or advancing its baseline", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "pull-conflict");
  const slug = "2026-07-01-01-conflict";
  const relative = `.journal/work/${slug}/work.md`;
  fs.mkdirSync(path.join(root, ".journal/work", slug), { recursive: true });
  fs.mkdirSync(path.join(store, ".journal/work", slug), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "pull-conflict", journalStore: store }));
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ sync: { enabled: true, mode: "colocated", path: root } }));
  fs.writeFileSync(path.join(root, relative), "title: base\n");
  fs.writeFileSync(path.join(store, relative), "title: base\n");
  pull({ target: root });

  fs.writeFileSync(path.join(store, relative), "title: local\n");
  fs.writeFileSync(path.join(root, relative), "title: remote\n");
  const conflict = pull({ target: root });

  assert.equal(conflict.conflicts.length, 1);
  assert.match(conflict.conflicts[0], /overlapping edits/);
  assert.equal(read(store, relative), "title: local\n");
});

test("pull reports remote deletion instead of deleting canonical journal history", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "pull-deletion");
  const slug = "2026-07-01-01-deletion";
  const relative = `.journal/work/${slug}/journal/2026-07-01-01-entry.md`;
  fs.mkdirSync(path.join(root, path.dirname(relative)), { recursive: true });
  fs.mkdirSync(path.join(store, path.dirname(relative)), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "pull-deletion", journalStore: store }));
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ sync: { enabled: true, mode: "colocated", path: root } }));
  fs.writeFileSync(path.join(root, `.journal/work/${slug}/work.md`), "---\nid: wi_deletion\n---\n");
  fs.writeFileSync(path.join(store, `.journal/work/${slug}/work.md`), "---\nid: wi_deletion\n---\n");
  fs.writeFileSync(path.join(root, relative), "durable\n");
  fs.writeFileSync(path.join(store, relative), "durable\n");
  pull({ target: root });
  fs.rmSync(path.join(root, relative));

  const conflict = pull({ target: root });

  assert.match(conflict.conflicts.join("\n"), /remote deletion requires manual review/);
  assert.equal(read(store, relative), "durable\n");
});

test("standalone pull fast-forwards the projection before canonical reconciliation", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "pull-standalone");
  const slug = "2026-07-01-01-standalone";
  const relative = `.journal/work/${slug}/work.md`;
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.mkdirSync(path.join(root, ".journal/work", slug), { recursive: true });
  fs.mkdirSync(path.join(store, ".journal/work", slug), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "pull-standalone", journalStore: store }));
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({ sync: { enabled: true, mode: "standalone", path: root } }));
  fs.writeFileSync(path.join(root, relative), "title: before\n");
  fs.writeFileSync(path.join(store, relative), "title: before\n");
  const calls = [];
  const runner = (_command, args) => {
    calls.push(args);
    if (args.includes("rev-parse")) return { status: 0, stdout: `${root}\n`, stderr: "" };
    if (args.includes("pull")) {
      fs.writeFileSync(path.join(root, relative), "title: after\n");
      return { status: 0, stdout: "updated\n", stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };

  const result = pull({ target: root, runner });

  assert.equal(result.pulled, true);
  assert.equal(read(store, relative), "title: after\n");
  assert.equal(calls.some((args) => args.includes("pull")), true);
});

test("sync pulls projection changes before publishing canonical work", () => {
  const root = target();
  const store = path.join(djournalHome, "projects", "sync-pull-first");
  const slug = "2026-07-01-01-sync";
  const relative = `.journal/work/${slug}/work.md`;
  fs.mkdirSync(path.join(root, ".journal/work", slug), { recursive: true });
  fs.mkdirSync(path.join(store, ".journal/work", slug), { recursive: true });
  fs.writeFileSync(path.join(root, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "sync-pull-first", journalStore: store }));
  fs.writeFileSync(path.join(store, ".journal/state.json"), JSON.stringify({ active_work_name: slug }));
  fs.writeFileSync(path.join(store, "config.json"), JSON.stringify({
    sync: { enabled: true, mode: "colocated", path: root },
    sharing: { sharedWorkItems: { [slug]: { sharedAt: "2026-07-01T00:00:00.000Z", sharedBy: "test@local" } } },
  }));
  fs.writeFileSync(path.join(root, relative), "---\nid: wi_sync\ntitle: base\n---\n");
  fs.writeFileSync(path.join(store, relative), "---\nid: wi_sync\ntitle: base\n---\n");
  pull({ target: root });
  fs.writeFileSync(path.join(root, relative), "---\nid: wi_sync\ntitle: remote\n---\n");

  const result = sync({ target: root });

  assert.equal(result.pulled.conflicts.length, 0);
  assert.equal(read(store, relative), "---\nid: wi_sync\ntitle: remote\n---\n");
  assert.equal(read(root, relative), "---\nid: wi_sync\ntitle: remote\n---\n");
});

test("install bootstraps global project store and migrates durable journal content", async () => {
  const root = target();
  fs.mkdirSync(path.join(root, ".journal/work/2026-07-01-01-demo"), { recursive: true });
  fs.mkdirSync(path.join(root, ".journal/.install"), { recursive: true });
  fs.writeFileSync(path.join(root, ".journal/state.json"), JSON.stringify({ active_work_name: "2026-07-01-01-demo" }));
  fs.writeFileSync(path.join(root, ".journal/config.json"), JSON.stringify({ sync: { enabled: true, mode: "colocated" } }));
  fs.writeFileSync(path.join(root, ".journal/.install/local.json"), "{}\n");
  fs.writeFileSync(path.join(root, ".journal/work/2026-07-01-01-demo/work.md"), "---\nid: wi_demo\n---\n");

  await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false });

  const marker = json(root, PROJECT_MARKER_PATH);
  assert.equal(marker.schemaVersion, 1);
  assert.equal(fs.existsSync(path.join(marker.journalStore, "config.json")), true);
  assert.equal(fs.existsSync(path.join(marker.journalStore, ".journal/state.json")), true);
  assert.equal(fs.existsSync(path.join(marker.journalStore, ".journal/work/2026-07-01-01-demo/work.md")), true);
  assert.equal(fs.existsSync(path.join(marker.journalStore, ".journal/config.json")), false);
  assert.equal(fs.existsSync(path.join(marker.journalStore, ".journal/.install/local.json")), false);
  assert.equal(json(marker.journalStore, "config.json").sync.enabled, true);
});

test("detection distinguishes supported and future harness evidence", () => {
  const root = target();
  fs.mkdirSync(path.join(root, ".claude"));
  fs.mkdirSync(path.join(root, ".pi"));
  const detected = detectHarnesses(root, { commandExists: (name) => name === "codex" });
  assert.deepEqual(detected.supported, ["codex", "claude-code", "pi"]);
  assert.deepEqual(detected.future, []);
});

test("non-interactive ambiguous detection requires explicit selection", async () => {
  await assert.rejects(
    selectHarnesses({ interactive: false }, { supported: ["codex", "claude-code"] }),
    (error) => error instanceof InstallerError && error.code === "HARNESS_SELECTION_REQUIRED",
  );
});

test("--all selects every supported harness including Pi and Grok Bot", async () => {
  assert.deepEqual(await selectHarnesses({ all: true }, { supported: [] }), ["codex", "claude-code", "pi", "grok-bot"]);
});

test("grok aliases normalize and a grok binary is not detection evidence", async () => {
  assert.deepEqual(
    await selectHarnesses({ harnesses: ["grok", "grokbot", "grok-bot"] }, { supported: [] }),
    ["grok-bot"],
  );
  const marked = target();
  fs.mkdirSync(path.join(marked, ".grokbot"));
  assert.deepEqual(
    detectHarnesses(marked, { commandExists: () => false }).supported,
    ["grok-bot"],
  );
  const bare = target();
  assert.deepEqual(
    detectHarnesses(bare, { commandExists: (name) => name === "grok" }).supported,
    [],
  );
});

test("grok-bot install copies the recipe without hook fragments and uninstalls only owned assets", async () => {
  const root = target();
  const planned = await install({
    sourceRoot,
    target: root,
    harnesses: ["grok"],
    interactive: false,
    dryRun: true,
  });
  for (const relative of [
    ".agents/rules/AUTOMATION.md",
    ".agents/skills/journal-entry/SKILL.md",
    ".agents/adapters/contract.md",
    "AGENTS.md",
    ".grokbot/README.md",
    "integrations/grok-bot/README.md",
    "integrations/grok-bot/getting-started.md",
    "integrations/grok-bot/skill-registration.md",
    "integrations/grok-bot/checkup.md",
    "integrations/grok-bot/peer-briefing.md",
    PROJECT_MARKER_PATH,
    MANIFEST_PATH,
  ]) {
    assert.equal(planned.operations.includes(relative), true, relative);
  }
  for (const relative of [".codex/hooks.json", ".claude/settings.json", "CLAUDE.md", ".pi/extensions/djournal.ts"]) {
    assert.equal(planned.operations.includes(relative), false, relative);
  }
  assert.equal(fs.existsSync(path.join(root, "AGENTS.md")), false);

  const installed = await install({ sourceRoot, target: root, harnesses: ["grok-bot"], interactive: false });
  assert.deepEqual(installed.harnesses, ["grok-bot"]);
  assert.equal(read(root, ".grokbot/README.md"), read(sourceRoot, ".grokbot/README.md"));
  assert.equal(read(root, "integrations/grok-bot/skill-registration.md"), read(sourceRoot, "integrations/grok-bot/skill-registration.md"));
  const owned = loadManifest(root).files.filter((record) => record.harness === "grok-bot");
  assert.equal(owned.length > 0, true);
  assert.equal(owned.every((record) => record.mode === "copy"), true);
  assert.equal(fs.existsSync(path.join(root, ".codex/hooks.json")), false);
  assert.equal(fs.existsSync(path.join(root, ".claude/settings.json")), false);
  assert.equal(fs.existsSync(path.join(root, ".pi/extensions/djournal.ts")), false);

  const health = doctor({ target: root, commandExists: () => false });
  assert.equal(health.ok, true);
  const byName = Object.fromEntries(health.checks.map((check) => [check.name, check]));
  assert.equal(byName["grok-bot cli"].ok, true);
  assert.match(byName["grok-bot cli"].detail, /not on PATH/);
  assert.match(byName["grok-bot cli"].detail, /hooks are not used/);
  assert.equal(byName["grok-bot agents"].ok, true);
  assert.equal(byName["grok-bot marker"].ok, true);
  assert.match(byName["grok-bot assets"].detail, /clean; instruction\/skill-only/);
  assert.equal(byName[".codex/hooks.json"], undefined);
  assert.equal(byName[".claude/settings.json"], undefined);
  assert.equal(byName[".pi/extensions/djournal.ts"], undefined);

  fs.writeFileSync(path.join(root, ".grokbot/local.txt"), "keep me\n");
  const removed = uninstall({ target: root, harnesses: ["grokbot"] });
  assert.equal(removed.action, "partial-uninstall");
  assert.deepEqual(removed.harnesses, []);
  assert.equal(fs.existsSync(path.join(root, ".grokbot/README.md")), false);
  assert.equal(fs.existsSync(path.join(root, "integrations/grok-bot/README.md")), false);
  assert.equal(read(root, ".grokbot/local.txt"), "keep me\n");
  assert.equal(fs.existsSync(path.join(root, ".agents/rules/AUTOMATION.md")), true);
  assert.equal(fs.existsSync(path.join(root, ".agents/skills/journal-entry/SKILL.md")), true);
});

test("--all includes grok-bot assets and other harness hooks", async () => {
  const root = target();
  const result = await install({ sourceRoot, target: root, all: true, interactive: false });
  assert.deepEqual(result.harnesses, ["claude-code", "codex", "grok-bot", "pi"]);
  assert.equal(fs.existsSync(path.join(root, ".codex/hooks.json")), true);
  assert.equal(fs.existsSync(path.join(root, ".claude/settings.json")), true);
  assert.equal(fs.existsSync(path.join(root, ".pi/extensions/djournal.ts")), true);
  assert.equal(fs.existsSync(path.join(root, "integrations/grok-bot/README.md")), true);

  const partial = uninstall({ target: root, harnesses: ["grok-bot"] });
  assert.deepEqual(partial.harnesses, ["claude-code", "codex", "pi"]);
  assert.equal(fs.existsSync(path.join(root, "integrations/grok-bot/README.md")), false);
  assert.equal(fs.existsSync(path.join(root, ".grokbot/README.md")), false);
  assert.equal(fs.existsSync(path.join(root, ".codex/hooks.json")), true);
  assert.equal(fs.existsSync(path.join(root, ".claude/settings.json")), true);
  assert.equal(fs.existsSync(path.join(root, ".pi/extensions/djournal.ts")), true);
  assert.equal(fs.existsSync(path.join(root, ".agents/rules/STATE.md")), true);
});

test("three-harness install is idempotent and partial/full uninstall preserves user content", async () => {
  const root = target();
  const agentsOriginal = "# Existing agents\n\nKeep this.\n";
  const claudeOriginal = "# Existing Claude\n\nKeep this too.\n";
  fs.writeFileSync(path.join(root, "AGENTS.md"), agentsOriginal);
  fs.writeFileSync(path.join(root, "CLAUDE.md"), claudeOriginal);
  fs.mkdirSync(path.join(root, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(root, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(root, ".codex/hooks.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "user-codex" }] }] }, custom: true }));
  fs.writeFileSync(path.join(root, ".claude/settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "user-claude" }] }] }, permissions: { defaultMode: "ask" } }));

  const options = { sourceRoot, target: root, harnesses: ["codex", "claude-code", "pi"], interactive: false };
  const first = await install(options);
  assert.equal(first.action, "install");
  assert.deepEqual(first.harnesses, ["claude-code", "codex", "pi"]);
  assert.equal(count(read(root, "AGENTS.md"), BEGIN), 1);
  assert.equal(count(read(root, "CLAUDE.md"), BEGIN), 1);
  assert.equal(json(root, ".codex/hooks.json").custom, true);
  assert.equal(json(root, ".claude/settings.json").permissions.defaultMode, "ask");
  assert.equal(read(root, ".pi/extensions/djournal.ts"), read(sourceRoot, ".pi/extensions/djournal.ts"));
  const piRecord = loadManifest(root).files.find((record) => record.path === ".pi/extensions/djournal.ts");
  assert.equal(piRecord.mode, "copy");
  assert.equal(piRecord.harness, "pi");
  assert.equal(fs.existsSync(path.join(root, ".journal/state.json")), false);
  const marker = json(root, PROJECT_MARKER_PATH);
  const claudeSettings = json(root, ".claude/settings.json");
  assert.equal(claudeSettings.permissions.additionalDirectories.includes(marker.journalStore), true);
  assert.equal(claudeSettings.permissions.allow.includes("Bash(journal status:*)"), true);
  assert.equal(claudeSettings.permissions.allow.includes("Bash(djournal update:*)"), true);
  assert.equal(claudeSettings.permissions.allow.includes("Bash(djournal recall:*)"), true);
  assert.equal(
    claudeSettings.hooks.SessionStart[0].hooks[0].statusMessage,
    "Loading journal workflow",
  );
  assert.equal(
    claudeSettings.hooks.Stop
      .flatMap((group) => group.hooks)
      .find((hook) => hook.args?.includes("--harness") && hook.args?.includes("claude-code"))
      ?.statusMessage,
    "Checking journal closure",
  );

  const second = await install(options);
  assert.equal(second.action, "upgrade");
  assert.equal(count(read(root, "AGENTS.md"), BEGIN), 1);
  assert.equal(json(root, ".codex/hooks.json").hooks.Stop.length, 2);
  assert.equal(status({ target: root }).clean, true);
  const piCheck = doctor({ target: root }).checks.find((check) => check.name === ".pi/extensions/djournal.ts");
  assert.equal(piCheck.ok, true);
  assert.match(piCheck.detail, /clean; Pi project trust required/);
  assert.equal(json(root, ".claude/settings.json").permissions.additionalDirectories.filter((item) => item === marker.journalStore).length, 1);

  const piPartial = uninstall({ target: root, harnesses: ["pi"] });
  assert.equal(piPartial.action, "partial-uninstall");
  assert.deepEqual(piPartial.harnesses, ["claude-code", "codex"]);
  assert.equal(fs.existsSync(path.join(root, ".pi/extensions/djournal.ts")), false);
  assert.equal(fs.existsSync(path.join(root, ".agents/adapters/pi/journal-hook.js")), true);

  const partial = uninstall({ target: root, harnesses: ["codex"] });
  assert.equal(partial.action, "partial-uninstall");
  assert.deepEqual(partial.harnesses, ["claude-code"]);
  assert.equal(json(root, ".codex/hooks.json").hooks.Stop.length, 1);
  assert.equal(fs.existsSync(path.join(root, ".agents/rules/AUTOMATION.md")), true);
  assert.equal(count(read(root, "CLAUDE.md"), BEGIN), 1);
  assert.equal(json(root, ".claude/settings.json").permissions.additionalDirectories.includes(marker.journalStore), true);

  fs.mkdirSync(path.join(root, ".journal/work/example"), { recursive: true });
  fs.writeFileSync(path.join(root, ".journal/work/example/work.md"), "history\n");
  fs.writeFileSync(path.join(root, ".journal/state.json"), JSON.stringify({ active_work_name: "example" }));
  const removed = uninstall({ target: root });
  assert.equal(removed.action, "uninstall");
  assert.equal(removed.conflicts.length, 0);
  assert.equal(read(root, "AGENTS.md"), agentsOriginal);
  assert.equal(read(root, "CLAUDE.md"), claudeOriginal);
  assert.equal(json(root, ".claude/settings.json").hooks.Stop.length, 1);
  assert.deepEqual(json(root, ".claude/settings.json").permissions, { defaultMode: "ask" });
  assert.equal(fs.existsSync(path.join(root, ".agents/rules/AUTOMATION.md")), false);
  assert.equal(read(root, ".journal/work/example/work.md"), "history\n");
  assert.deepEqual(json(root, ".journal/state.json"), { active_work_name: "example" });
  assert.equal(fs.existsSync(path.join(root, MANIFEST_PATH)), false);
});

test("status distinguishes CLI, project assets, and cached npm availability", async () => {
  const root = target();
  const cacheFile = path.join(root, "cache/update-check.json");
  await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false });
  writeCache({
    checkedAt: "2026-07-28T12:00:00.000Z",
    latestVersion: newerVersion,
    distTag: "latest",
  }, { cacheFile });

  const current = status({ target: root, sourceRoot, cacheFile, env: {}, allowTest: true });
  assert.equal(current.toolVersion, sourceVersion);
  assert.equal(current.cliVersion, sourceVersion);
  assert.equal(current.projectVersion, sourceVersion);
  assert.equal(current.latestVersion, newerVersion);
  assert.equal(current.updateAvailable, true);
  assert.equal(current.projectUpdateAvailable, false);

  const manifest = json(root, MANIFEST_PATH);
  manifest.toolVersion = olderVersion;
  fs.writeFileSync(path.join(root, MANIFEST_PATH), `${JSON.stringify(manifest, null, 2)}\n`);
  const staleAssets = status({ target: root, sourceRoot, cacheFile, env: {}, allowTest: true });
  assert.equal(staleAssets.toolVersion, olderVersion);
  assert.equal(staleAssets.projectVersion, olderVersion);
  assert.equal(staleAssets.projectUpdateAvailable, true);
});

test("upgrade and uninstall preserve user edits outside managed instruction blocks", async () => {
  const root = target();
  fs.writeFileSync(path.join(root, "AGENTS.md"), "# Existing agents\n\nOriginal agent guidance.\n");
  fs.writeFileSync(path.join(root, "CLAUDE.md"), "# Existing Claude\n\nOriginal Claude guidance.\n");

  const options = { sourceRoot, target: root, harnesses: ["codex", "claude-code"], interactive: false };
  await install(options);

  const editedAgents = `# Added after install\n\n${read(root, "AGENTS.md")}\nAgent footer added after install.\n`;
  const editedClaude = `# Added after install\n\n${read(root, "CLAUDE.md")}\nClaude footer added after install.\n`;
  fs.writeFileSync(path.join(root, "AGENTS.md"), editedAgents);
  fs.writeFileSync(path.join(root, "CLAUDE.md"), editedClaude);
  const expectedAgents = removeManagedBlock(editedAgents).text;
  const expectedClaude = removeManagedBlock(editedClaude).text;

  await upgrade({ sourceRoot, target: root, interactive: false });
  assert.match(read(root, "AGENTS.md"), /Added after install/);
  assert.match(read(root, "AGENTS.md"), /Agent footer added after install/);
  assert.match(read(root, "CLAUDE.md"), /Added after install/);
  assert.match(read(root, "CLAUDE.md"), /Claude footer added after install/);
  assert.equal(count(read(root, "AGENTS.md"), BEGIN), 1);
  assert.equal(count(read(root, "CLAUDE.md"), BEGIN), 1);

  uninstall({ target: root });
  assert.equal(read(root, "AGENTS.md"), expectedAgents);
  assert.equal(read(root, "CLAUDE.md"), expectedClaude);
});

test("upgrade refuses a corrupted managed instruction block without rewriting the file", async () => {
  const root = target();
  fs.writeFileSync(path.join(root, "AGENTS.md"), "# Existing\n\nKeep this content.\n");
  await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false });
  const corrupted = read(root, "AGENTS.md").replace(END, "<!-- boundary removed -->");
  fs.writeFileSync(path.join(root, "AGENTS.md"), corrupted);

  await assert.rejects(
    upgrade({ sourceRoot, target: root, interactive: false }),
    (error) => error instanceof InstallerError && error.code === "ASSET_CONFLICT",
  );
  assert.equal(read(root, "AGENTS.md"), corrupted);
});

test("reinstall restores missing instruction blocks and preserves unmarked text", async () => {
  const root = target();
  await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false });
  const agents = "# Restored from Git\n\nKeep these instructions.\n";
  const claude = "# Personal project guidance\n\nKeep this too.\n";
  fs.writeFileSync(path.join(root, "AGENTS.md"), agents);
  fs.writeFileSync(path.join(root, "CLAUDE.md"), claude);
  const manifest = read(root, MANIFEST_PATH);

  await upgrade({ sourceRoot, target: root, dryRun: true });
  assert.equal(read(root, "AGENTS.md"), agents);
  assert.equal(read(root, "CLAUDE.md"), claude);
  assert.equal(read(root, MANIFEST_PATH), manifest);

  await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false });
  await upgrade({ sourceRoot, target: root });
  assert.equal(count(read(root, "AGENTS.md"), BEGIN), 1);
  assert.equal(count(read(root, "CLAUDE.md"), BEGIN), 1);
  uninstall({ target: root });
  assert.equal(read(root, "AGENTS.md"), agents);
  assert.equal(read(root, "CLAUDE.md"), claude);
});

test("upgrade recreates deleted instruction files", async () => {
  const root = target();
  await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false });
  fs.unlinkSync(path.join(root, "AGENTS.md"));
  fs.unlinkSync(path.join(root, "CLAUDE.md"));
  await upgrade({ sourceRoot, target: root });
  assert.equal(count(read(root, "AGENTS.md"), BEGIN), 1);
  assert.equal(count(read(root, "CLAUDE.md"), BEGIN), 1);
});

test("Claude project skills install, upgrade and uninstall independently of account configuration", async () => {
  const root = target();
  const previousConfig = process.env.CLAUDE_CONFIG_DIR;
  const alternateConfig = target();
  process.env.CLAUDE_CONFIG_DIR = alternateConfig;
  try {
    await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false });
    assert.equal(fs.existsSync(path.join(root, ".claude/skills")), false);
    await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false, dryRun: true });
    assert.equal(fs.existsSync(path.join(root, ".claude/skills")), false);
    await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false });
    await upgrade({ sourceRoot, target: root });
    const skills = sourceInventory(sourceRoot).filter((file) => file.startsWith(".agents/skills/"));
    assert.ok(skills.length > 0);
    for (const source of skills) {
      const destination = source.replace(".agents/skills/", ".claude/skills/");
      assert.equal(read(root, destination), read(sourceRoot, source));
      const record = loadManifest(root).files.find((file) => file.path === destination);
      assert.equal(record.mode, "copy");
      assert.equal(record.harness, "claude-code");
    }
    assert.deepEqual(fs.readdirSync(alternateConfig), []);
    uninstall({ target: root, harnesses: ["claude-code"] });
    assert.equal(fs.existsSync(path.join(root, ".claude/skills")), false);
    assert.ok(fs.existsSync(path.join(root, ".agents/skills/journal-entry/SKILL.md")));
  } finally {
    if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousConfig;
  }
});

test("Claude skills preserve existing and modified files", async () => {
  const root = target();
  const skill = ".claude/skills/journal-entry/SKILL.md";
  fs.mkdirSync(path.dirname(path.join(root, skill)), { recursive: true });
  fs.writeFileSync(path.join(root, skill), "User's journal skill\n");
  await assert.rejects(
    install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false }),
    (error) => error.code === "ASSET_CONFLICT",
  );
  assert.equal(read(root, skill), "User's journal skill\n");
  assert.equal(fs.existsSync(path.join(root, "AGENTS.md")), false);
  fs.writeFileSync(path.join(root, skill), read(sourceRoot, ".agents/skills/journal-entry/SKILL.md"));
  await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false });
  assert.equal(loadManifest(root).files.find((file) => file.path === skill).created, false);
  uninstall({ target: root, harnesses: ["claude-code"] });
  assert.equal(read(root, skill), read(sourceRoot, ".agents/skills/journal-entry/SKILL.md"));

  await install({ sourceRoot, target: root, harnesses: ["claude-code"], interactive: false });
  fs.writeFileSync(path.join(root, skill), "Edited after install\n");
  await assert.rejects(upgrade({ sourceRoot, target: root }), (error) => error.code === "ASSET_CONFLICT");
  assert.ok(uninstall({ target: root, harnesses: ["claude-code"] }).conflicts.includes(skill));
  assert.equal(read(root, skill), "Edited after install\n");
});

test("upgrade adds Claude skills to older installs and updates supporting resources", async () => {
  const root = target();
  const incoming = target();
  for (const relative of [...sourceInventory(sourceRoot), "AGENTS.md", "package.json", ".claude/settings.json"]) {
    const destination = path.join(incoming, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(sourceRoot, relative), destination);
  }
  const resource = ".agents/skills/journal-entry/references/example.md";
  fs.mkdirSync(path.dirname(path.join(incoming, resource)), { recursive: true });
  fs.writeFileSync(path.join(incoming, resource), "Example v1\n");
  await install({ sourceRoot: incoming, target: root, harnesses: ["claude-code"], interactive: false });
  // Model the pre-fix manifest and filesystem, which had no Claude skill copies.
  const manifest = loadManifest(root);
  for (const file of manifest.files.filter((file) => file.path.startsWith(".claude/skills/"))) {
    fs.unlinkSync(path.join(root, file.path));
  }
  manifest.files = manifest.files.filter((file) => !file.path.startsWith(".claude/skills/"));
  fs.writeFileSync(path.join(root, MANIFEST_PATH), JSON.stringify(manifest));
  await upgrade({ sourceRoot: incoming, target: root });
  assert.equal(read(root, ".claude/skills/journal-entry/references/example.md"), "Example v1\n");
  fs.writeFileSync(path.join(incoming, resource), "Example v2\n");
  await upgrade({ sourceRoot: incoming, target: root });
  assert.equal(read(root, ".claude/skills/journal-entry/references/example.md"), "Example v2\n");
  assert.equal(status({ target: root }).clean, true);
  uninstall({ target: root, harnesses: ["claude-code"] });
  assert.equal(fs.existsSync(path.join(root, ".claude/skills")), false);
  assert.equal(read(root, resource), "Example v2\n");
});

test("upgrade migrates generic portable and Claude skills to the journal namespace", async () => {
  const root = target();
  await install({ sourceRoot: legacySkillSource(), target: root, harnesses: ["claude-code"], interactive: false });
  const oldManifest = read(root, MANIFEST_PATH);
  assert.ok(fs.existsSync(path.join(root, ".claude/skills/resume/SKILL.md")));
  await upgrade({ sourceRoot, target: root, dryRun: true });
  assert.equal(read(root, MANIFEST_PATH), oldManifest);
  assert.equal(fs.existsSync(path.join(root, ".claude/skills/journal-resume/SKILL.md")), false);
  await upgrade({ sourceRoot, target: root });
  for (const prefix of [".agents/skills", ".claude/skills"]) {
    assert.deepEqual(fs.readdirSync(path.join(root, prefix)).sort(), fs.readdirSync(path.join(sourceRoot, ".agents/skills")).sort());
    assert.equal(read(root, `${prefix}/journal-resume/SKILL.md`), read(sourceRoot, ".agents/skills/journal-resume/SKILL.md"));
    assert.ok(fs.existsSync(path.join(root, `${prefix}/journal-entry/SKILL.md`)));
  }
  assert.equal(status({ target: root }).clean, true);
  await upgrade({ sourceRoot, target: root });
  assert.equal(status({ target: root }).clean, true);
  uninstall({ target: root });
  assert.equal(fs.existsSync(path.join(root, ".agents/skills")), false);
  assert.equal(fs.existsSync(path.join(root, ".claude/skills")), false);
});

test("skill namespace upgrade preserves modified obsolete copies and leaves the manifest intact", async () => {
  const legacy = legacySkillSource();
  for (const prefix of [".agents/skills", ".claude/skills"]) {
    const root = target();
    await install({ sourceRoot: legacy, target: root, harnesses: ["claude-code"], interactive: false });
    const old = `${prefix}/resume/SKILL.md`;
    fs.appendFileSync(path.join(root, old), "\nLocal guidance\n");
    const before = read(root, old);
    const manifest = read(root, MANIFEST_PATH);
    await assert.rejects(upgrade({ sourceRoot, target: root }), (error) => error.code === "ASSET_CONFLICT");
    assert.equal(read(root, old), before);
    assert.equal(read(root, MANIFEST_PATH), manifest);
    assert.equal(fs.existsSync(path.join(root, prefix, "journal-resume/SKILL.md")), false);
  }
});

test("skill namespace upgrade keeps pre-existing unowned generic skills", async () => {
  const root = target();
  const legacy = legacySkillSource();
  const original = read(legacy, ".agents/skills/resume/SKILL.md");
  for (const prefix of [".agents/skills", ".claude/skills"]) {
    fs.mkdirSync(path.join(root, prefix, "resume"), { recursive: true });
    fs.writeFileSync(path.join(root, prefix, "resume/SKILL.md"), original);
  }
  await install({ sourceRoot: legacy, target: root, harnesses: ["claude-code"], interactive: false });
  await upgrade({ sourceRoot, target: root });
  uninstall({ target: root });
  for (const prefix of [".agents/skills", ".claude/skills"]) {
    assert.equal(read(root, `${prefix}/resume/SKILL.md`), original);
    assert.equal(fs.existsSync(path.join(root, prefix, "journal-resume/SKILL.md")), false);
  }
});

test("instructions-only dry-run makes no changes", async () => {
  const root = target();
  const result = await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false, dryRun: true });
  assert.equal(result.dryRun, true);
  assert.equal(fs.readdirSync(root).length, 0);
});

test("malformed shared JSON fails before installation writes", async () => {
  const root = target();
  fs.mkdirSync(path.join(root, ".codex"));
  fs.writeFileSync(path.join(root, ".codex/hooks.json"), "{");
  await assert.rejects(
    install({ sourceRoot, target: root, harnesses: ["codex"], interactive: false }),
    (error) => error instanceof InstallerError && error.code === "DOCTOR_FAILED",
  );
  assert.equal(fs.existsSync(path.join(root, MANIFEST_PATH)), false);
  assert.equal(fs.existsSync(path.join(root, "spec.md")), false);
  assert.equal(fs.existsSync(path.join(root, ".agents/rules/AUTOMATION.md")), false);
});

test("upgrade accepts injected Claude permissions moved to settings.local.json", async () => {
  const root = target();
  const options = { sourceRoot, target: root, harnesses: ["claude-code"], interactive: false };
  await install(options);
  const settingsPath = path.join(root, ".claude/settings.json");
  const installed = json(root, ".claude/settings.json");
  const moved = installed.permissions;
  assert.ok(moved.allow.length > 0);
  fs.writeFileSync(path.join(root, ".claude/settings.local.json"), JSON.stringify({ permissions: moved }, null, 2));
  delete installed.permissions;
  fs.writeFileSync(settingsPath, JSON.stringify(installed, null, 2));
  const before = fs.readFileSync(settingsPath);

  const result = await install(options);
  assert.equal(result.action, "upgrade");
  assert.deepEqual(json(root, ".claude/settings.json"), JSON.parse(before), "settings.json must not regain local permissions");
  assert.deepEqual(json(root, ".claude/settings.local.json"), { permissions: moved });
  const record = loadManifest(root).files.find((item) => item.path === ".claude/settings.json");
  assert.deepEqual(record.injectedPermissions, {});

  await install(options);
  assert.deepEqual(json(root, ".claude/settings.json"), JSON.parse(before));
  const removed = uninstall({ target: root });
  assert.equal(removed.conflicts.length, 0);
  assert.deepEqual(json(root, ".claude/settings.local.json"), { permissions: moved });
});

test("upgrade restores individually removed Claude permissions without conflict", async () => {
  const root = target();
  const options = { sourceRoot, target: root, harnesses: ["claude-code"], interactive: false };
  await install(options);
  const settings = json(root, ".claude/settings.json");
  settings.permissions.allow = settings.permissions.allow.filter((item) => item !== "Bash(djournal recall:*)");
  delete settings.permissions.additionalDirectories;
  fs.writeFileSync(path.join(root, ".claude/settings.json"), JSON.stringify(settings, null, 2));

  assert.equal((await install(options)).action, "upgrade");
  const upgraded = json(root, ".claude/settings.json");
  assert.equal(upgraded.permissions.allow.filter((item) => item === "Bash(djournal recall:*)").length, 1);
  assert.equal(upgraded.permissions.allow.filter((item) => item === "Bash(journal status:*)").length, 1);
  assert.equal(upgraded.permissions.additionalDirectories.length, 1);
});

test("permission removal still reports malformed permission values", () => {
  const injected = { allow: ["Bash(journal status:*)"] };
  assert.deepEqual(removePermissionsConfig({}, injected), { value: {}, conflicts: [] });
  assert.deepEqual(removePermissionsConfig({ permissions: { allow: [] } }, injected), { value: {}, conflicts: [] });
  assert.deepEqual(
    removePermissionsConfig({ permissions: { allow: "Bash(journal status:*)" } }, injected).conflicts,
    ["permissions.allow"],
  );
});

test("source instruction markers are not nested and self-install is a no-op", async () => {
  assert.equal(managedBlockBody("plain\n"), "plain\n");
  assert.equal(managedBlockBody(`${BEGIN}\nbody\n${END}\n`), "body");
  assert.equal(managedBlockBody(`intro\n${LEGACY_BEGIN}\nold body\n${LEGACY_END}\n`), "old body");
  const sourceAgents = read(sourceRoot, "AGENTS.md");
  assert.equal(count(sourceAgents, BEGIN), 1, "source AGENTS.md carries its managed block");

  const fresh = target();
  await install({ sourceRoot, target: fresh, harnesses: ["claude-code"], interactive: false });
  assert.equal(count(read(fresh, "AGENTS.md"), BEGIN), 1);
  assert.equal(read(fresh, "AGENTS.md"), sourceAgents);

  const self = target();
  fs.writeFileSync(path.join(self, "AGENTS.md"), sourceAgents);
  fs.writeFileSync(path.join(self, "CLAUDE.md"), read(sourceRoot, "CLAUDE.md"));
  await install({ sourceRoot, target: self, harnesses: ["claude-code"], interactive: false });
  await install({ sourceRoot, target: self, harnesses: ["claude-code"], interactive: false });
  assert.equal(read(self, "AGENTS.md"), sourceAgents);
  assert.equal(read(self, "CLAUDE.md"), read(sourceRoot, "CLAUDE.md"));
});

test("symlink destinations are rejected before writes", async () => {
  const root = target();
  const outside = target();
  fs.symlinkSync(outside, path.join(root, ".agents"), "dir");
  await assert.rejects(
    install({ sourceRoot, target: root, instructionsOnly: true, interactive: false }),
    (error) => error instanceof InstallerError && error.code === "UNSAFE_PATH",
  );
  assert.equal(fs.readdirSync(outside).length, 0);
  assert.equal(fs.existsSync(path.join(root, MANIFEST_PATH)), false);
});

test("upgrade adopts copied assets that already match the incoming version", async (t) => {
  const root = target();
  const incoming = target();
  t.after(() => fs.rmSync(incoming, { recursive: true, force: true }));
  for (const relative of [...sourceInventory(sourceRoot), "AGENTS.md", "package.json"]) {
    const destination = path.join(incoming, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(sourceRoot, relative), destination);
  }
  await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false });
  const relative = ".agents/skills/journal-recall/SKILL.md";
  const originalRecord = loadManifest(root).files.find((record) => record.path === relative);
  const updated = `${read(root, relative)}\nIncoming recall guidance.\n`;
  fs.writeFileSync(path.join(incoming, relative), updated);
  fs.writeFileSync(path.join(root, relative), updated);
  assert.equal(status({ target: root }).clean, false);

  await upgrade({ sourceRoot: incoming, target: root, interactive: false });

  assert.equal(read(root, relative), updated);
  const record = loadManifest(root).files.find((item) => item.path === relative);
  assert.notEqual(record.installedHash, originalRecord.installedHash);
  assert.equal(record.created, originalRecord.created);
  assert.equal(status({ target: root }).clean, true);
  await upgrade({ sourceRoot: incoming, target: root, interactive: false });
  assert.deepEqual(loadManifest(root).files.find((item) => item.path === relative), record);
});

test("modified copied assets block upgrade and survive uninstall with ownership retained", async () => {
  const root = target();
  await install({ sourceRoot, target: root, instructionsOnly: true, interactive: false });
  fs.appendFileSync(path.join(root, ".agents/rules/AUTOMATION.md"), "\nlocal modification\n");
  await assert.rejects(
    upgrade({ sourceRoot, target: root, interactive: false }),
    (error) => error instanceof InstallerError && error.code === "ASSET_CONFLICT",
  );
  const result = uninstall({ target: root });
  assert.equal(result.action, "uninstall-with-conflicts");
  assert.deepEqual(result.conflicts, [".agents/rules/AUTOMATION.md"]);
  assert.match(read(root, ".agents/rules/AUTOMATION.md"), /local modification/);
  const manifest = loadManifest(root);
  assert.deepEqual(manifest.files.map((record) => record.path), [".agents/rules/AUTOMATION.md"]);
});

test("Pi extension conflicts preserve user content and manifest ownership", async () => {
  const occupied = target();
  fs.mkdirSync(path.join(occupied, ".pi/extensions"), { recursive: true });
  fs.writeFileSync(path.join(occupied, ".pi/extensions/djournal.ts"), "export default function userExtension() {}\n");
  await assert.rejects(
    install({ sourceRoot, target: occupied, harnesses: ["pi"], interactive: false }),
    (error) => error instanceof InstallerError && error.code === "ASSET_CONFLICT",
  );
  assert.match(read(occupied, ".pi/extensions/djournal.ts"), /userExtension/);
  assert.equal(fs.existsSync(path.join(occupied, MANIFEST_PATH)), false);

  const root = target();
  await install({ sourceRoot, target: root, harnesses: ["pi"], interactive: false });
  fs.appendFileSync(path.join(root, ".pi/extensions/djournal.ts"), "\n// local modification\n");
  assert.equal(status({ target: root }).clean, false);
  assert.match(doctor({ target: root }).checks.find((check) => check.name === ".pi/extensions/djournal.ts").detail, /modified/);
  await assert.rejects(
    upgrade({ sourceRoot, target: root, interactive: false }),
    (error) => error instanceof InstallerError && error.code === "ASSET_CONFLICT",
  );
  const result = uninstall({ target: root, harnesses: ["pi"] });
  assert.deepEqual(result.conflicts, [".pi/extensions/djournal.ts"]);
  assert.deepEqual(result.harnesses, ["pi"]);
  assert.match(read(root, ".pi/extensions/djournal.ts"), /local modification/);
});

test("injected transaction failure rolls every file back", async () => {
  const root = target();
  await assert.rejects(
    install({ sourceRoot, target: root, instructionsOnly: true, interactive: false, failAfter: 3 }),
    /injected transaction failure/,
  );
  for (const relative of sourceInventory(sourceRoot)) {
    assert.equal(fs.existsSync(path.join(root, relative)), false, relative);
  }
  assert.equal(fs.existsSync(path.join(root, "AGENTS.md")), false);
  assert.equal(fs.existsSync(path.join(root, MANIFEST_PATH)), false);
  assert.equal(fs.existsSync(path.join(root, ".journal/.install/transaction.json")), false);
});

function importProject(t) {
  const directory = target();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = path.join(directory, "store");
  fs.mkdirSync(store);
  fs.writeFileSync(path.join(directory, PROJECT_MARKER_PATH), JSON.stringify({ schemaVersion: 1, projectKey: "imports", journalStore: store }));
  const write = (root, relative, body) => {
    const file = path.join(root, ".journal", relative);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body);
  };
  write(directory, "work/chosen/work.md", "---\nslug: chosen\ntitle: Chosen\n---\n");
  write(directory, "work/chosen/journal/entry.md", "# Original\n");
  return { directory, store, write };
}

test("one-time import previews without writes, preserves metadata and assets, and is idempotent", (t) => {
  const { importJournal } = require("../../lib/installer/index.js");
  const { directory, store, write } = importProject(t);
  write(directory, "work/chosen/docs/chart.svg", "<svg/>\n");
  write(directory, "work/chosen/decisions/decision.md", "# Decision\n");
  write(directory, "state.json", '{"active_work_name":"chosen"}');
  write(directory, "config.json", '{"sync":{"enabled":true}}');
  write(directory, ".install/manifest.json", "{}");
  fs.writeFileSync(path.join(store, "config.json"), '{"sync":{"enabled":false}}');
  const preview = importJournal({ target: directory, dryRun: true });
  assert.equal(preview.entryCount, 2); assert.equal(preview.files.length, 4);
  assert.equal(fs.existsSync(path.join(store, ".journal")), false);
  const result = importJournal({ target: directory, fingerprint: preview.fingerprint });
  assert.equal(result.newEntryCount, 2);
  assert.equal(read(store, ".journal/work/chosen/docs/chart.svg"), "<svg/>\n");
  assert.equal(read(store, ".journal/work/chosen/work.md"), read(directory, ".journal/work/chosen/work.md"));
  assert.deepEqual(json(store, "config.json"), { sync: { enabled: false } });
  for (const file of [".journal/state.json", ".journal/config.json", ".journal/.install", ".sync"]) assert.equal(fs.existsSync(path.join(store, file)), false);
  const again = importJournal({ target: directory, dryRun: true });
  assert.equal(again.newEntryCount, 0); assert.ok(again.files.every(file => file.status === "unchanged"));
  assert.equal(importJournal({ target: directory, fingerprint: again.fingerprint }).newEntryCount, 0);
});

test("import blocks the entire batch on divergent content", (t) => {
  const { importJournal } = require("../../lib/installer/index.js");
  const { directory, store, write } = importProject(t);
  write(store, "work/chosen/journal/entry.md", "# Local\n");
  write(directory, "work/another/work.md", "# Another\n");
  const preview = importJournal({ target: directory, dryRun: true });
  assert.deepEqual(preview.conflicts, ["work/chosen/journal/entry.md"]);
  const result = importJournal({ target: directory, fingerprint: preview.fingerprint });
  assert.equal(result.conflicts.length, 1);
  assert.equal(fs.existsSync(path.join(store, ".journal/work/another")), false);
  assert.equal(fs.existsSync(path.join(store, ".journal/work/chosen/work.md")), false);
  assert.equal(read(store, ".journal/work/chosen/journal/entry.md"), "# Local\n");
});

test("import rejects changed previews and requires confirmation of current contents", (t) => {
  const { importJournal } = require("../../lib/installer/index.js");
  for (const change of ["source", "destination", "removed"]) {
    const { directory, store, write } = importProject(t);
    const preview = importJournal({ target: directory, dryRun: true });
    if (change === "removed") fs.renameSync(path.join(directory, ".journal"), path.join(directory, "moved"));
    else write(change === "source" ? directory : store, "work/chosen/journal/entry.md", "# Changed\n");
    assert.throws(() => importJournal({ target: directory, fingerprint: preview.fingerprint }), { code: "IMPORT_CHANGED" });
    assert.equal(fs.existsSync(path.join(store, ".journal/work/chosen/work.md")), false);
  }
});

test("import rejects symlinks in source and destination, including dangling links", (t) => {
  const { importJournal } = require("../../lib/installer/index.js");
  for (const kind of ["source-file", "source-root", "source-work", "destination-root", "destination-directory", "dangling-destination"]) {
    const { directory, store } = importProject(t);
    const outside = path.join(directory, "outside"); fs.mkdirSync(outside);
    let link;
    if (kind === "source-file") link = path.join(directory, ".journal/work/chosen/link.md");
    if (kind === "source-work") link = path.join(directory, ".journal/work/linked");
    if (kind === "source-root") { fs.renameSync(path.join(directory, ".journal"), path.join(directory, "original")); link = path.join(directory, ".journal"); }
    if (kind === "destination-root") link = path.join(store, ".journal");
    if (kind === "destination-directory") { fs.mkdirSync(path.join(store, ".journal")); link = path.join(store, ".journal/work"); }
    if (kind === "dangling-destination") { fs.mkdirSync(path.join(store, ".journal/work/chosen"), { recursive: true }); link = path.join(store, ".journal/work/chosen/work.md"); }
    fs.symlinkSync(kind === "dangling-destination" ? path.join(outside, "missing") : outside, link);
    assert.throws(() => importJournal({ target: directory, dryRun: true }), { code: "UNSAFE_PATH" }, kind);
    assert.deepEqual(fs.readdirSync(outside), []);
  }
});

test("import handles absent journals, local canonical storage and mismatched work slugs", (t) => {
  const { importJournal } = require("../../lib/installer/index.js");
  const { directory, store, write } = importProject(t);
  assert.deepEqual(importJournal({ target: directory, source: path.join(directory, "missing"), dryRun: true }).workItems, []);
  assert.equal(importJournal({ target: directory, source: store, dryRun: true }).alreadyLocal, true);
  write(directory, "work/chosen/work.md", "---\nslug: different\n---\n");
  assert.throws(() => importJournal({ target: directory, dryRun: true }), { code: "INVALID_JOURNAL" });
});
