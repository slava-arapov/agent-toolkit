import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, normalizeVendoredSkillPaths, findPluginRootPaths } from "../lib/core.mjs";
import { buildPlan, applyPlan, readManifest, writeManifest, manifestPath } from "../lib/plan.mjs";
import { exists, isLink } from "../lib/core.mjs";
import { readCodexToml } from "../lib/mcp-toml.mjs";

const SKILL = (name, extra = "") => `---\nname: ${name}\ndescription: test skill ${name}\n---\n\nBody of ${name}.\n${extra}`;

function fixture({ withLabSkill = false, collision = false, requiredMissing = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "agent-toolkit-test-"));
  const home = path.join(base, "home");
  const repo = path.join(base, "repo");
  const write = (p, content) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content, "utf8");
  };

  write(path.join(repo, "skills", "alpha", "SKILL.md"), SKILL("alpha"));
  write(path.join(repo, "skills", "beta", "SKILL.md"), SKILL("beta"));
  write(
    path.join(repo, "agents", "rev.md"),
    [
      "---",
      "description: test reviewer",
      "agents:",
      "  opencode:",
      "    mode: subagent",
      "    permissions:",
      "      - action: edit",
      '        resource: "*"',
      "        effect: deny",
      "  claude:",
      "    tools: Read, Grep",
      "  codex:",
      "    model_reasoning_effort: high",
      "---",
      "",
      "Review body.",
      "",
    ].join("\n"),
  );
  write(path.join(repo, "instructions", "10-workflow.md"), "# Workflow\n\nRule one.\n");
  write(path.join(repo, "mcp", "settings.json"), '{ "timeout": { "startup": 1000 } }\n');
  write(path.join(repo, "mcp", "servers", "demo-remote.json"), '{ "type": "remote", "url": "https://example.invalid/mcp" }\n');
  write(path.join(repo, "mcp", "servers", "demo-local.json"), '{ "type": "local", "command": ["echo", "hi"] }\n');
  if (withLabSkill) write(path.join(repo, "lab", "skills", "gamma", "SKILL.md"), SKILL("gamma"));
  if (collision) write(path.join(repo, "lab", "skills", "alpha", "SKILL.md"), SKILL("alpha"));

  const sources = [
    "order: [core, lab]",
    "mounts:",
    '  - path: "~/.agents/skills"',
    "    agents: [opencode, codex]",
    "sources:",
    '  core: { path: ".", skills: skills, agents: agents, instructions: instructions, mcp: mcp/servers }',
    requiredMissing
      ? '  lab: { path: "lab", required: true }'
      : '  lab: { path: "lab", required: false }',
    "targets:",
    "  opencode:",
    '    agents: "~/.config/opencode/agents"',
    '    instructions: "~/.config/opencode/AGENTS.md"',
    '    config: "~/.config/opencode/opencode.json"',
    "  claude:",
    '    agents: "~/.claude/agents"',
    '    instructions: "~/.claude/CLAUDE.md"',
    "  codex:",
    '    agents: "~/.codex/agents"',
    '    instructions: "~/.codex/AGENTS.md"',
    '    config: "~/.codex/config.toml"',
    "",
  ].join("\n");
  write(path.join(repo, "sources.yaml"), sources);
  return { base, home, repo };
}

const cfgOf = (f) => loadConfig(f.repo, f.home);
const quiet = () => {};
const addMcp = (f, name, config) => fs.writeFileSync(path.join(f.repo, "mcp", "servers", `${name}.json`), JSON.stringify(config) + "\n", "utf8");

test("повреждённый манифест не считается пустым", () => {
  const f = fixture();
  fs.mkdirSync(path.dirname(manifestPath(f.repo)), { recursive: true });
  fs.writeFileSync(manifestPath(f.repo), "{ invalid");
  assert.throws(() => buildPlan(cfgOf(f)), /повреждён манифест/);
});

test("MCP Codex и Claude добавляются и удаляются, чужие серверы сохраняются", () => {
  const f = fixture();
  const sourcesPath = path.join(f.repo, "sources.yaml");
  const sources = fs.readFileSync(sourcesPath, "utf8")
    .replace('    instructions: "~/.claude/CLAUDE.md"', '    instructions: "~/.claude/CLAUDE.md"\n    config: "~/.claude.json"');
  fs.writeFileSync(sourcesPath, sources);
  fs.mkdirSync(path.join(f.home, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(f.home, ".codex", "config.toml"), '[mcp_servers.manual]\nurl = "https://example.invalid/manual"\n');
  fs.writeFileSync(path.join(f.home, ".claude.json"), JSON.stringify({ mcpServers: { manual: { type: "http", url: "https://example.invalid/manual" } } }));
  let cfg = cfgOf(f);
  cfg.mounts = [];
  let plan = buildPlan(cfg);
  assert.deepEqual(plan.desired.errors, []);
  applyPlan(cfg, plan, readManifest(f.repo), quiet);
  assert.match(fs.readFileSync(path.join(f.home, ".codex", "config.toml"), "utf8"), /demo-remote/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(f.home, ".claude.json"), "utf8")).mcpServers["demo-remote"]);
  fs.rmSync(path.join(f.repo, "mcp", "servers", "demo-remote.json"));
  cfg = cfgOf(f);
  cfg.mounts = [];
  plan = buildPlan(cfg);
  applyPlan(cfg, plan, readManifest(f.repo), quiet);
  const codex = fs.readFileSync(path.join(f.home, ".codex", "config.toml"), "utf8");
  const claude = JSON.parse(fs.readFileSync(path.join(f.home, ".claude.json"), "utf8"));
  assert.doesNotMatch(codex, /demo-remote/);
  assert.match(codex, /manual/);
  assert.equal(claude.mcpServers["demo-remote"], undefined);
  assert.ok(claude.mcpServers.manual);
});

test("изменённая вручную MCP-запись не удаляется после исключения из выбора", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  cfg.mounts = [];
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  const file = path.join(f.home, ".config", "opencode", "opencode.json");
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  config.mcp.servers["demo-remote"].metadata = { note: "manual" };
  fs.writeFileSync(file, JSON.stringify(config));
  fs.rmSync(path.join(f.repo, "mcp", "servers", "demo-remote.json"));
  const plan = buildPlan(cfg);
  assert.ok(plan.conflicts.some((conflict) => conflict.path === file && conflict.reason.includes("удаление запрещено")));
  assert.throws(() => applyPlan(cfg, plan, readManifest(f.repo), quiet), /конфликт/);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).mcp.servers["demo-remote"].metadata.note, "manual");
});

test("null вместо списка MCP-серверов блокирует запись", () => {
  const f = fixture();
  const file = path.join(f.home, ".config", "opencode", "opencode.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"mcp":{"servers":null}}');
  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.desired.errors.some((error) => error.includes("opencode")));
  assert.throws(() => applyPlan(cfgOf(f), plan, readManifest(f.repo), quiet), /ошибки/);
  assert.equal(fs.readFileSync(file, "utf8"), '{"mcp":{"servers":null}}');
});

test("невалидная существующая MCP-запись возвращает JSON с ошибкой", () => {
  const f = fixture();
  const file = path.join(f.home, ".config", "opencode", "opencode.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcp: { servers: { "demo-remote": { type: "local" } } } }));
  const result = run(["plan", "--json", "--root", f.home, "--repo", f.repo]);
  assert.equal(result.status, 1);
  assert.ok(JSON.parse(result.stdout).errors.length);
});

test("plan предлагает ссылки и рендер, но ничего не меняет", () => {
  const f = fixture();
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.desired.errors.length, 0);
  assert.equal(plan.actions.filter((a) => a.kind === "mkdir").length, 1);
  assert.equal(plan.actions.filter((a) => a.kind === "link").length, 2);
  assert.equal(plan.actions.filter((a) => a.kind === "write").length, 6);
  assert.equal(plan.actions.filter((a) => a.kind === "mcp").length, 2);
  assert.equal(exists(path.join(f.home, ".agents", "skills")), false);
});

test("apply идемпотентен", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  const after = buildPlan(cfg);
  assert.equal(after.actions.length, 0);
  assert.ok(isLink(path.join(f.home, ".agents", "skills", "alpha")));
  assert.ok(exists(path.join(f.home, ".config", "opencode", "AGENTS.md")));
  assert.ok(exists(path.join(f.home, ".codex", "agents", "rev.toml")));
  assert.ok(exists(path.join(f.home, ".claude", "CLAUDE.md")));
  assert.equal(exists(path.join(f.home, ".cline")), false);
});

test("переход с Cline сохраняет старые файлы и снимает их с учёта", () => {
  const f = fixture();
  const dir = path.join(f.home, "custom-client-path");
  const agent = path.join(dir, "agent-toolkit-rev.yaml");
  const rules = path.join(dir, "rules.md");
  const config = path.join(dir, "mcp.json");
  const identity = `cline:${config}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(agent, "manually edited agent\n");
  fs.writeFileSync(config, '{"mcpServers":{"manual":{}}}');
  fs.writeFileSync(path.join(f.repo, "agent-toolkit.local.yaml"), 'targets:\n  cline: { instructions: "~/custom-client-path/rules.md" }\n');
  const hash = "0".repeat(40);
  const fingerprint = "0".repeat(64);
  const ownership = { "demo-remote": { version: 1, managed: fingerprint, full: fingerprint } };
  writeManifest(f.repo, { items: {
    [agent]: { kind: "agent", hash },
    [rules]: { kind: "instructions", hash },
    [config]: { kind: "config", hash },
  }, mcpOwnership: { [identity]: ownership } });

  const doctor = run(["doctor", "--root", f.home, "--repo", f.repo]);
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.doesNotMatch(doctor.stdout + doctor.stderr, /custom-client-path/);
  const cfg = cfgOf(f);
  const plan = buildPlan(cfg);
  assert.deepEqual(plan.desired.errors, []);
  assert.deepEqual(plan.actions.filter((action) => [agent, rules, config].includes(action.path))
    .map((action) => action.kind), ["forget", "forget", "forget"]);
  const applied = applyPlan(cfg, plan, plan.manifest, quiet);
  for (const file of [agent, rules, config]) assert.equal(applied.items[file], undefined);
  assert.deepEqual(applied.mcpOwnership[identity], ownership);
  assert.equal(fs.readFileSync(agent, "utf8"), "manually edited agent\n");
  assert.equal(fs.readFileSync(config, "utf8"), '{"mcpServers":{"manual":{}}}');
  assert.equal(exists(rules), false);
  assert.deepEqual(buildPlan(cfg).actions, []);

  fs.rmSync(path.join(path.dirname(manifestPath(f.repo)), "mcp-key"));
  assert.throws(() => buildPlan(cfg), /отсутствует ключ состояния/);
});

test("Cline отклоняется в основных целях, областях скиллов и каноне субагентов", () => {
  const f = fixture();
  const sources = path.join(f.repo, "sources.yaml");
  fs.appendFileSync(sources, '  cline: { instructions: "~/.cline/rules.md" }\nskillTargets: { alpha: [cline] }\n');
  const agent = path.join(f.repo, "agents", "rev.md");
  fs.writeFileSync(agent, fs.readFileSync(agent, "utf8").replace("agents:\n", "agents:\n  cline: {}\n"));
  const { desired } = buildPlan(cfgOf(f));
  assert.match(desired.errors.join("\n"), /targets: неизвестный агент "cline"/);
  assert.match(desired.errors.join("\n"), /skillTargets: неизвестный агент "cline"/);
  assert.match(desired.errors.join("\n"), /неизвестный агент "cline" в блоке agents/);
  assert.ok(desired.rendered.every((entry) => entry.agent !== "cline"));
});

test("plan и apply направляют незавершённый журнал Cline в прежнюю версию", () => {
  const f = fixture();
  const state = path.dirname(manifestPath(f.repo));
  const journal = path.join(state, "mcp-journal.json");
  const config = path.join(f.home, ".cline", "mcp.json");
  const contents = JSON.stringify({ version: 1, path: config, identity: `cline:${config}`, backup: null,
    beforeFile: "before", afterFile: "after", beforeManifest: "before", afterManifest: "after", nextManifest: "{}" });
  fs.mkdirSync(state);
  fs.writeFileSync(journal, contents);
  for (const command of ["plan", "apply"]) {
    const result = run([command, "--root", f.home, "--repo", f.repo]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Cline MCP:.*apply прежней версии Toolkit/);
    assert.equal(fs.readFileSync(journal, "utf8"), contents);
    assert.equal(exists(manifestPath(f.repo)), false);
    assert.equal(exists(config), false);
  }

  const lock = path.join(state, "mcp.lock");
  fs.writeFileSync(lock, "stale lock");
  const blocked = run(["apply", "--root", f.home, "--repo", f.repo]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /обнаружена блокировка/);
  assert.equal(fs.readFileSync(lock, "utf8"), "stale lock");
  const diagnosis = run(["plan", "--root", f.home, "--repo", f.repo]);
  assert.equal(diagnosis.status, 1);
  assert.match(diagnosis.stderr, /Cline MCP:.*apply прежней версии Toolkit/);
});

test("удалённый из репозитория скилл снимается со ссылкой", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  fs.rmSync(path.join(f.repo, "skills", "beta"), { recursive: true });
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.broken.length, 1);
  applyPlan(cfgOf(f), plan, readManifest(f.repo), quiet);
  assert.equal(exists(path.join(f.home, ".agents", "skills", "beta")), false);
});

test("skillTargets снимает общую ссылку и сохраняет ссылку Claude Code", () => {
  const f = fixture();
  const config = path.join(f.repo, "sources.yaml");
  const original = fs.readFileSync(config, "utf8").replace(
    "mounts:\n", 'mounts:\n  - path: "~/.claude/skills"\n    agents: [claude]\n',
  );
  fs.writeFileSync(config, original);
  const shared = path.join(f.home, ".agents", "skills");
  const sharedLink = path.join(shared, "alpha");
  const claudeLink = path.join(f.home, ".claude", "skills", "alpha");
  const foreignDir = path.join(f.home, "foreign-skill");
  const foreignLink = path.join(shared, "foreign");
  const initial = cfgOf(f);
  applyPlan(initial, buildPlan(initial), readManifest(f.repo), quiet);
  assert.ok(isLink(sharedLink));
  assert.ok(isLink(claudeLink));
  fs.mkdirSync(foreignDir);
  fs.symlinkSync(foreignDir, foreignLink, process.platform === "win32" ? "junction" : "dir");

  fs.writeFileSync(config, original + "skillTargets: { alpha: [claude] }\n");
  const cfg = cfgOf(f);
  const plan = buildPlan(cfg);
  assert.deepEqual(plan.desired.errors, []);
  assert.deepEqual(plan.actions.map(({ kind, path: file }) => [kind, file]), [["unlink", sharedLink]]);
  applyPlan(cfg, plan, readManifest(f.repo), quiet);
  assert.equal(exists(sharedLink), false);
  assert.equal(readManifest(f.repo).items[sharedLink], undefined);
  assert.ok(isLink(claudeLink));
  assert.ok(isLink(path.join(shared, "beta")));
  assert.ok(isLink(foreignLink));
  assert.deepEqual(buildPlan(cfg).actions, []);

  fs.mkdirSync(sharedLink);
  const withLocalSkill = buildPlan(cfg);
  assert.deepEqual(withLocalSkill.actions, []);
  assert.deepEqual(withLocalSkill.conflicts, []);
  assert.ok(withLocalSkill.untracked.includes(sharedLink));
});

test("skillTargets проверяет форму карты, имена и доступность точки", () => {
  const f = fixture();
  const config = path.join(f.repo, "sources.yaml");
  const original = fs.readFileSync(config, "utf8");
  for (const [value, error] of [
    ["null", /должен быть картой/],
    ["{ alpha: [] }", /непустой список/],
    ["{ missing: [opencode, codex] }", /скилл "missing" не объявлен/],
    ["{ alpha: [unknown] }", /неизвестный агент "unknown"/],
    ["{ alpha: [opencode] }", /нет подходящей точки/],
  ]) {
    fs.writeFileSync(config, original + `skillTargets: ${value}\n`);
    assert.match(buildPlan(cfgOf(f)).desired.errors.join("\n"), error);
  }
  const duplicate = original.replace(
    "mounts:\n", 'mounts:\n  - path: "~/.agents/../.agents/skills"\n    agents: [claude]\n',
  );
  fs.writeFileSync(config, duplicate + "skillTargets: { alpha: [claude] }\n");
  assert.match(buildPlan(cfgOf(f)).desired.errors.join("\n"), /повторяется путь монтирования/);
});

test("skillTargets снимает учёт отсутствующей и заменённой ссылки", () => {
  const f = fixture();
  const config = path.join(f.repo, "sources.yaml");
  const original = fs.readFileSync(config, "utf8").replace(
    "mounts:\n", 'mounts:\n  - path: "~/.claude/skills"\n    agents: [claude]\n',
  );
  fs.writeFileSync(config, original);
  const initial = cfgOf(f);
  applyPlan(initial, buildPlan(initial), readManifest(f.repo), quiet);
  const missing = path.join(f.home, ".agents", "skills", "alpha");
  const replaced = path.join(f.home, ".agents", "skills", "beta");
  const foreign = path.join(f.home, "foreign-skill");
  fs.unlinkSync(missing);
  fs.unlinkSync(replaced);
  fs.mkdirSync(foreign);
  fs.symlinkSync(foreign, replaced, process.platform === "win32" ? "junction" : "dir");
  fs.writeFileSync(config, original + "skillTargets: { alpha: [claude], beta: [claude] }\n");

  const cfg = cfgOf(f);
  const plan = buildPlan(cfg);
  assert.deepEqual(plan.desired.errors, []);
  assert.deepEqual(plan.actions.map((action) => action.kind), ["forget", "forget"]);
  assert.ok(plan.untracked.includes(replaced));
  const manifest = applyPlan(cfg, plan, readManifest(f.repo), quiet);
  assert.equal(manifest.items[missing], undefined);
  assert.equal(manifest.items[replaced], undefined);
  assert.equal(fs.realpathSync(replaced), fs.realpathSync(foreign));
  assert.equal(exists(missing), false);
  assert.deepEqual(buildPlan(cfg).actions, []);
});

test("skillTargets отклоняет общую точку, доступную по двум путям", () => {
  const f = fixture();
  const config = path.join(f.repo, "sources.yaml");
  const original = fs.readFileSync(config, "utf8").replace(
    "mounts:\n", 'mounts:\n  - path: "~/.claude/skills"\n    agents: [claude]\n',
  );
  const shared = path.join(f.home, ".agents");
  fs.mkdirSync(shared, { recursive: true });
  fs.symlinkSync(shared, path.join(f.home, ".claude"), process.platform === "win32" ? "junction" : "dir");
  fs.writeFileSync(config, original + "skillTargets: { alpha: [claude] }\n");
  assert.match(buildPlan(cfgOf(f)).desired.errors.join("\n"), /повторяется путь монтирования/);
});

test("migrate отказывается переносить каталог при ошибке skillTargets", () => {
  const f = fixture();
  fs.appendFileSync(path.join(f.repo, "sources.yaml"), "skillTargets: { missing: [claude] }\n");
  const real = path.join(f.home, ".agents", "skills", "alpha");
  fs.mkdirSync(real, { recursive: true });
  const result = run(["migrate", "--root", f.home, "--repo", f.repo]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /skillTargets/);
  assert.ok(fs.lstatSync(real).isDirectory());
});

test("реальный каталог на месте скилла — конфликт, а не молчаливая перезапись", () => {
  const f = fixture();
  fs.mkdirSync(path.join(f.home, ".agents", "skills", "alpha"), { recursive: true });
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.conflicts.length, 1);
});

test("коллизия имён источников и отсутствующий обязательный источник — ошибки", () => {
  const collided = buildPlan(cfgOf(fixture({ collision: true })));
  assert.ok(collided.desired.errors.some((e) => e.includes("alpha")));

  const missing = buildPlan(cfgOf(fixture({ requiredMissing: true })));
  assert.ok(missing.desired.errors.some((e) => e.includes("обязательный источник")));
});

test("потеря манифеста не превращает свои ссылки в untracked", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  fs.rmSync(manifestPath(f.repo), { force: true });
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.untracked.length, 0);
  assert.ok(plan.actions.every((action) => action.kind === "mcp" && action.entry.ops.every((op) => op.kind === "adopt")));
  assert.equal(plan.conflicts.length, 0);
  const restored = applyPlan(cfgOf(f), plan, { items: {} }, quiet);
  assert.ok(Object.keys(restored.items).some((k) => k.endsWith("alpha")));
});

test("лабораторный скилл монтируется наравне с core", () => {
  const f = fixture({ withLabSkill: true });
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  assert.ok(isLink(path.join(f.home, ".agents", "skills", "gamma")));
});

test("стандартная раскладка источника применяется без явных ключей", () => {
  const f = fixture();
  const ov = path.join(f.base, "std-overlay");
  fs.mkdirSync(path.join(ov, "skills", "std-skill"), { recursive: true });
  fs.writeFileSync(path.join(ov, "skills", "std-skill", "SKILL.md"), SKILL("std-skill"), "utf8");
  fs.mkdirSync(path.join(ov, "mcp", "servers"), { recursive: true });
  fs.writeFileSync(path.join(ov, "mcp", "servers", "std-server.json"), '{"type":"remote","url":"https://example.invalid/mcp"}\n', "utf8");
  fs.writeFileSync(
    path.join(f.repo, "agent-toolkit.local.yaml"),
    `sources:\n  std:\n    path: ${JSON.stringify(ov.replace(/\\/g, "/"))}\n`,
    "utf8",
  );

  const cfg = cfgOf(f);
  assert.equal(cfg.errors.length, 0);
  assert.equal(cfg.sources.std.skills, "skills");
  assert.equal(cfg.sources.std.mcp, "mcp/servers");
  assert.ok(cfg.order.includes("std"));

  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  assert.ok(isLink(path.join(f.home, ".agents", "skills", "std-skill")));
  const conf = JSON.parse(fs.readFileSync(path.join(f.home, ".config", "opencode", "opencode.json"), "utf8"));
  assert.ok(conf.mcp.servers["std-server"]);
});

test("несколько оверлеев монтируются наравне с core", () => {
  const f = fixture();
  const mk = (name) => {
    const dir = path.join(f.base, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), SKILL(name), "utf8");
    return dir;
  };
  const first = mk("overlay-one");
  const second = mk("overlay-two");
  const asPath = (p) => JSON.stringify(p.replace(/\\/g, "/"));
  fs.writeFileSync(
    path.join(f.repo, "agent-toolkit.local.yaml"),
    [
      "sources:",
      `  overlay-one: { path: ${asPath(first)} }`,
      `  overlay-two: { path: ${asPath(second)} }`,
      "order: [overlay-one, overlay-two]",
      "",
    ].join("\n"),
    "utf8",
  );
  const cfg = cfgOf(f);
  assert.equal(cfg.errors.length, 0);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  assert.ok(isLink(path.join(f.home, ".agents", "skills", "overlay-one")));
  assert.ok(isLink(path.join(f.home, ".agents", "skills", "overlay-two")));
});

test("источник вне order — ошибка, а не молчаливый пропуск", () => {
  const f = fixture();
  const sourcesPath = path.join(f.repo, "sources.yaml");
  const base = fs.readFileSync(sourcesPath, "utf8").replace("targets:", '  extra: { path: "lab" }\ntargets:');
  fs.writeFileSync(sourcesPath, base, "utf8");
  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.desired.errors.some((e) => e.includes('отсутствует в order')));
});

test("сгенерированные файлы содержат ограничения для каждого агента", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  const claude = fs.readFileSync(path.join(f.home, ".claude", "agents", "rev.md"), "utf8");
  assert.match(claude, /tools: Read, Grep/);
  const codex = fs.readFileSync(path.join(f.home, ".codex", "agents", "rev.toml"), "utf8");
  assert.match(codex, /developer_instructions = """/);
  const opencode = fs.readFileSync(path.join(f.home, ".config", "opencode", "agents", "rev.md"), "utf8");
  assert.match(opencode, /mode: subagent/);
});

test("чужая ссылка вне источников не удаляется, а попадает в untracked", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const foreign = path.join(f.base, "foreign-skill");
  fs.mkdirSync(foreign, { recursive: true });
  const link = path.join(f.home, ".agents", "skills", "foreign");
  fs.symlinkSync(foreign, link, "junction");
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.untracked.length, 1);
  assert.equal(plan.actions.filter((a) => a.path === link).length, 0);
});

test("битая ссылка объявленного скилла пересоздаётся за один apply", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const gone = path.join(f.repo, "skills", ".gone");
  fs.mkdirSync(gone, { recursive: true });
  const link = path.join(f.home, ".agents", "skills", "alpha");
  fs.unlinkSync(link);
  fs.symlinkSync(gone, link, "junction");
  fs.rmSync(gone, { recursive: true, force: true });

  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.broken.length, 1);
  assert.ok(plan.actions.some((a) => a.kind === "relink" && a.path === link));
  applyPlan(cfgOf(f), plan, readManifest(f.repo), quiet);
  assert.ok(isLink(link));
  assert.equal(buildPlan(cfgOf(f)).actions.length, 0);
});

test("apply сохраняет незнакомые ключи конфига OpenCode", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const confPath = path.join(f.home, ".config", "opencode", "opencode.json");
  const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
  conf.model = "provider/model";
  fs.writeFileSync(confPath, JSON.stringify(conf), "utf8");

  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const after = JSON.parse(fs.readFileSync(confPath, "utf8"));
  assert.equal(after.model, "provider/model");
  assert.deepEqual(Object.keys(after.mcp.servers).sort(), ["demo-local", "demo-remote"]);
});

test("MCP собирается из фрагментов и фильтруется локальным выбором", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const full = JSON.parse(fs.readFileSync(path.join(f.home, ".config", "opencode", "opencode.json"), "utf8"));
  assert.deepEqual(Object.keys(full.mcp.servers).sort(), ["demo-local", "demo-remote"]);
  assert.equal(full.mcp.timeout.startup, 1000);

  fs.writeFileSync(path.join(f.repo, "agent-toolkit.local.yaml"), "mcp: [demo-remote]\n", "utf8");
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const filtered = JSON.parse(fs.readFileSync(path.join(f.home, ".config", "opencode", "opencode.json"), "utf8"));
  assert.deepEqual(Object.keys(filtered.mcp.servers), ["demo-remote"]);
});

test("неизвестный сервер в локальном выборе — ошибка", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.repo, "agent-toolkit.local.yaml"), "mcp: [nope]\n", "utf8");
  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.desired.errors.some((e) => e.includes("не объявлен")));
});

test("правка сгенерированного файла перезаписывается при apply", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  const target = path.join(f.home, ".claude", "CLAUDE.md");
  fs.writeFileSync(target, "# ручная правка\n", "utf8");
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.actions.filter((a) => a.kind === "write").length, 1);
});

void writeManifest;

import { spawnSync } from "node:child_process";
const BIN = path.resolve("bin/agent-toolkit.mjs");

function run(args, env = process.env) {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

test("плагинные пути вендорного скилла приводятся к его каталогу", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-toolkit-vendor-"));
  const core = path.join(dir, "ui-ux-pro-max");
  fs.mkdirSync(path.join(core, "references"), { recursive: true });
  const own = 'python "${CLAUDE_PLUGIN_ROOT}/.claude/skills/ui-ux-pro-max/scripts/search.py" "<query>" --domain ux\n';
  fs.writeFileSync(path.join(core, "SKILL.md"), own, "utf8");
  fs.writeFileSync(path.join(core, "references", "rules.md"), "см. scripts/search.py\n", "utf8");
  const sibling = path.join(dir, "design-system");
  fs.mkdirSync(sibling, { recursive: true });
  const foreign = 'python "${CLAUDE_PLUGIN_ROOT}/.claude/skills/ui-ux-pro-max/scripts/search.py"\n';
  fs.writeFileSync(path.join(sibling, "SKILL.md"), foreign, "utf8");

  assert.deepEqual(normalizeVendoredSkillPaths(dir), ["ui-ux-pro-max/SKILL.md"]);
  assert.equal(fs.readFileSync(path.join(core, "SKILL.md"), "utf8"), 'python "scripts/search.py" "<query>" --domain ux\n');
  assert.equal(fs.readFileSync(path.join(core, "references", "rules.md"), "utf8"), "см. scripts/search.py\n");
  assert.equal(fs.readFileSync(path.join(sibling, "SKILL.md"), "utf8"), foreign);
  assert.deepEqual(findPluginRootPaths(dir), ["design-system/SKILL.md"]);
});

test("doctor: незакрытый плагинный путь в вендорном скилле — ошибка", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const skill = path.join(f.repo, "vendor", "uiux", "ui-ux-pro-max");
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, "SKILL.md"), 'python "${CLAUDE_PLUGIN_ROOT}/.claude/skills/ui-ux-pro-max/scripts/search.py"\n', "utf8");
  fs.writeFileSync(
    path.join(f.repo, "vendor.yaml"),
    [
      "sources:",
      "  uiux:",
      "    repo: https://example.invalid/skills",
      `    ref: ${"0".repeat(40)}`,
      "    paths:",
      "      - .claude/skills/ui-ux-pro-max",
      "",
    ].join("\n"),
    "utf8",
  );

  const r = run(["doctor", "--root", f.home, "--repo", f.repo]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ui-ux-pro-max\/SKILL\.md ссылается на \$\{CLAUDE_PLUGIN_ROOT\}/);
});

test("doctor: предупреждение не меняет код возврата, ошибка меняет", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);

  fs.writeFileSync(path.join(f.home, ".claude", "CLAUDE.md"), "# правка руками\n", "utf8");
  const warned = run(["doctor", "--root", f.home, "--repo", f.repo]);
  assert.equal(warned.status, 0);
  assert.match(warned.stderr, /правили руками|обновится/);

  fs.rmSync(path.join(f.repo, "skills", "beta"), { recursive: true, force: true });
  const errored = run(["doctor", "--root", f.home, "--repo", f.repo]);
  assert.equal(errored.status, 1);
});

test("repeat-apply: повторный apply после правки репозитория возвращает ссылки", () => {
  const f = fixture();
  const cfg = cfgOf(f);
  applyPlan(cfg, buildPlan(cfg), readManifest(f.repo), quiet);
  fs.rmSync(path.join(f.repo, "skills", "beta"), { recursive: true, force: true });
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  assert.equal(exists(path.join(f.home, ".agents", "skills", "beta")), false);
  fs.mkdirSync(path.join(f.repo, "skills", "beta"), { recursive: true });
  fs.writeFileSync(path.join(f.repo, "skills", "beta", "SKILL.md"), SKILL("beta"), "utf8");
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  assert.ok(isLink(path.join(f.home, ".agents", "skills", "beta")));
});

test("MCP: незнакомый ключ и timeout в MCP-фрагменте — ошибки", () => {
  const f = fixture();
  addMcp(f, "bad-key", { type: "local", command: ["echo"], foo: 1 });
  addMcp(f, "bad-timeout", { type: "local", command: ["echo"], timeout: 10 });
  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.desired.errors.some((e) => e.includes('ключ "foo"')));
  assert.ok(plan.desired.errors.some((e) => e.includes('"timeout"')));
});

test("OpenCode сохраняет дополнительные поля и чужие серверы при обновлении", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const configPath = path.join(f.home, ".config", "opencode", "opencode.json");
  const conf = JSON.parse(fs.readFileSync(configPath, "utf8"));
  conf.mcp.servers["demo-remote"].metadata = { note: "keep" };
  conf.mcp.servers.manual = { type: "remote", url: "https://example.invalid/manual" };
  fs.writeFileSync(configPath, JSON.stringify(conf));
  addMcp(f, "demo-remote", { type: "remote", url: "https://example.invalid/updated" });
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const { servers } = JSON.parse(fs.readFileSync(configPath, "utf8")).mcp;
  assert.equal(servers["demo-remote"].url, "https://example.invalid/updated");
  assert.deepEqual(servers["demo-remote"].metadata, { note: "keep" });
  assert.deepEqual(servers.manual, conf.mcp.servers.manual);
  const trash = path.join(f.home, ".agent-toolkit-trash");
  const backups = fs.readdirSync(trash).flatMap((dir) => fs.readdirSync(path.join(trash, dir)));
  assert.ok(backups.includes("opencode-opencode.json"));
});

test("OpenCode: битый существующий конфиг — ошибка без перезаписи", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const configPath = path.join(f.home, ".config", "opencode", "opencode.json");
  fs.writeFileSync(configPath, "{ broken", "utf8");
  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.desired.errors.some((e) => e.includes("не парсится")));
  assert.equal(fs.readFileSync(configPath, "utf8"), "{ broken");
});

test("Удаление канона удаляет сгенерированного агента", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const agentPath = path.join(f.home, ".codex", "agents", "rev.toml");
  assert.ok(exists(agentPath));
  fs.rmSync(path.join(f.repo, "agents", "rev.md"));
  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.actions.some((a) => a.kind === "delete" && a.path === agentPath));
  applyPlan(cfgOf(f), plan, readManifest(f.repo), quiet);
  assert.equal(exists(agentPath), false);
});

test("Codex: исключённый фрагмент не требует env", () => {
  const f = fixture();
  addMcp(f, "excluded-env", { type: "remote", url: "https://example.invalid/{env:TOOLKIT_TEST_UNUSED_VAR}" });
  fs.writeFileSync(path.join(f.repo, "agent-toolkit.local.yaml"), "mcp: [demo-remote]\n", "utf8");
  delete process.env.TOOLKIT_TEST_UNUSED_VAR;
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.desired.errors.length, 0);
});

test("MCP: CLI читает локальные переменные выбранного источника и окружение", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.repo, "agent-toolkit.local.yaml"), [
    "sources:", "  first: { path: ../first }", "  second: { path: ../second }",
    "  unused: { path: ../unused, enabled: false }",
    "targets:", '  claude: { config: "~/.claude.json" }',
  ].join("\n"));
  const source = { type: "local", command: ["echo"], environment: {
    SHARED: "{env:TOOLKIT_TEST_LOCAL_SHARED}",
    FALLBACK: "{env:TOOLKIT_TEST_LOCAL_FALLBACK}",
    OVERRIDE: "{env:TOOLKIT_TEST_LOCAL_OVERRIDE}",
  } };
  for (const name of ["first", "second", "unused"]) {
    const dir = path.join(f.base, name, "mcp", "servers");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(source));
    fs.writeFileSync(path.join(f.base, name, ".env"), name === "unused"
      ? "invalid"
      : `TOOLKIT_TEST_LOCAL_SHARED='${name}#fixture{env:LITERAL}' # comment\nTOOLKIT_TEST_LOCAL_OVERRIDE=file\n`);
  }
  fs.writeFileSync(path.join(f.repo, ".env"), "TOOLKIT_TEST_LOCAL_FALLBACK=root\n");
  const shellKey = process.platform === "win32" ? "toolkit_test_local_override" : "TOOLKIT_TEST_LOCAL_OVERRIDE";
  const env = { ...process.env, [shellKey]: "shell" };
  const args = ["--root", f.home, "--repo", f.repo];
  const applied = run(["apply", ...args], env);
  assert.equal(applied.status, 0, applied.stderr);
  assert.doesNotMatch(applied.stdout + applied.stderr, /#fixture/);
  const claude = JSON.parse(fs.readFileSync(path.join(f.home, ".claude.json"), "utf8"));
  const codex = readCodexToml(fs.readFileSync(path.join(f.home, ".codex", "config.toml"), "utf8"));
  for (const name of ["first", "second"]) {
    const expected = { SHARED: `${name}#fixture{env:LITERAL}`, FALLBACK: "root", OVERRIDE: "shell" };
    assert.deepEqual(claude.mcpServers[name].env, expected);
    assert.deepEqual({ ...codex.mcp_servers[name].env }, expected);
  }
  const plan = run(["plan", "--json", ...args], env);
  assert.equal(plan.status, 0, plan.stderr);
  assert.deepEqual(JSON.parse(plan.stdout).mcpActions, []);
  assert.equal(run(["doctor", ...args], env).status, 0);

  const empty = run(["plan", "--json", ...args], { ...env, [shellKey]: "" });
  assert.equal(empty.status, 1);
  assert.match(empty.stdout, /TOOLKIT_TEST_LOCAL_OVERRIDE.*не задана или пуста/);
  fs.writeFileSync(path.join(f.base, "first", ".env"), "TOOLKIT_TEST_LOCAL_SHARED='fixture-value\n");
  const invalid = run(["plan", "--json", ...args], env);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /\.env:1/);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /fixture-value/);
});

test("migrate переносит каталог даже при ошибках MCP", () => {
  const f = fixture();
  const skill = path.join(f.home, ".agents", "skills", "alpha");
  fs.mkdirSync(skill, { recursive: true });
  const differentCase = path.join(path.dirname(skill), "Beta");
  fs.mkdirSync(differentCase);
  fs.writeFileSync(path.join(skill, "SKILL.md"), SKILL("alpha"));
  fs.writeFileSync(path.join(f.repo, "mcp", "servers", "bad.json"), "{");
  fs.writeFileSync(path.join(f.repo, ".env"), "invalid");
  const args = ["migrate", "--root", f.home, "--repo", f.repo];
  const preview = run([...args, "--dry-run"]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /alpha/);
  assert.equal(isLink(skill), false);
  const migrated = run(args);
  assert.equal(migrated.status, 0, migrated.stderr);
  assert.equal(isLink(skill), true);
  assert.equal(isLink(differentCase), false);
});

test("leak не выводит значения из .env с Git и без него", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.repo, "leak-patterns.txt"), "fixture-secret-value\n");
  fs.writeFileSync(path.join(f.repo, ".env"), "TOKEN=fixture-secret-value\n");
  const args = ["leak", "--repo", f.repo];
  const withoutGit = run(args);
  assert.equal(withoutGit.status, 0, withoutGit.stderr);
  assert.doesNotMatch(withoutGit.stdout + withoutGit.stderr, /fixture-secret-value/);

  const initialized = spawnSync("git", ["-C", f.repo, "init", "--quiet"], { encoding: "utf8" });
  assert.equal(initialized.status, 0, initialized.stderr);
  const staged = spawnSync("git", ["-C", f.repo, "add", "--force", "--", ".env"], { encoding: "utf8" });
  assert.equal(staged.status, 0, staged.stderr);
  const withGit = run(args);
  assert.equal(withGit.status, 1);
  assert.match(withGit.stderr, /\.env/);
  assert.doesNotMatch(withGit.stdout + withGit.stderr, /fixture-secret-value/);
});

test("Codex: env внутри oauth не требуется", () => {
  const f = fixture();
  addMcp(f, "oauth-env", { type: "remote", url: "https://example.invalid/mcp", oauth: "{env:TOOLKIT_TEST_OAUTH_UNUSED}" });
  delete process.env.TOOLKIT_TEST_OAUTH_UNUSED;
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.desired.errors.length, 0);
});

test("MCP: изменение конфига после plan отменяет apply", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const configPath = path.join(f.home, ".config", "opencode", "opencode.json");
  addMcp(f, "demo-local", { type: "local", command: ["other"] });

  const plan = buildPlan(cfgOf(f));
  const changed = JSON.parse(fs.readFileSync(configPath, "utf8"));
  changed.extra = true;
  fs.writeFileSync(configPath, JSON.stringify(changed, null, 2) + "\n", "utf8");
  assert.throws(() => applyPlan(cfgOf(f), plan, readManifest(f.repo), quiet), /изменилась после plan/);
});

test("doctor видит сгенерированные файлы", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const r = run(["doctor", "--root", f.home, "--repo", f.repo]);
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stderr, /пропал сгенерированный файл/);
});

test("Порядок фрагментов инструкций сохраняется", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.repo, "instructions", "20-extra.md"), "# Extra\n\nRule two.\n", "utf8");
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const rules = fs.readFileSync(path.join(f.home, ".codex", "AGENTS.md"), "utf8");
  assert.ok(rules.indexOf("# Workflow") < rules.indexOf("# Extra"));
});

test("null отключает агента", () => {
  const f = fixture();
  const p = path.join(f.repo, "agents", "rev.md");
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("  codex:\n    model_reasoning_effort: high\n", "  codex:\n"), "utf8");
  const plan = buildPlan(cfgOf(f));
  assert.equal(plan.desired.errors.length, 0);
  assert.equal(plan.actions.some((a) => a.path === path.join(f.home, ".codex", "agents", "rev.toml")), false);
});

test("MCP: удаление конфига после plan отменяет apply до записи других артефактов", () => {
  const f = fixture();
  applyPlan(cfgOf(f), buildPlan(cfgOf(f)), readManifest(f.repo), quiet);
  const configPath = path.join(f.home, ".config", "opencode", "opencode.json");
  addMcp(f, "demo-local", { type: "local", command: ["other"] });
  fs.mkdirSync(path.join(f.repo, "skills", "gamma"), { recursive: true });
  fs.writeFileSync(path.join(f.repo, "skills", "gamma", "SKILL.md"), SKILL("gamma"), "utf8");

  const plan = buildPlan(cfgOf(f));
  assert.ok(plan.actions.some((a) => a.kind === "link" && a.path.endsWith("gamma")));
  fs.rmSync(configPath);
  assert.throws(() => applyPlan(cfgOf(f), plan, readManifest(f.repo), quiet), /изменилась после plan/);
  assert.equal(exists(path.join(f.home, ".agents", "skills", "gamma")), false);
});
