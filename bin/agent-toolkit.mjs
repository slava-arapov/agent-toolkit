#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import YAML from "yaml";
import { loadConfig, exists, isDir, isLink, linkTarget, hashFile, sha1, normalizeVendoredSkillPaths, findPluginRootPaths } from "../lib/core.mjs";
import { buildPlan, applyPlan, migratePlan, applyMigrate, readManifest, repoTags } from "../lib/plan.mjs";
import { recoverMcp, withMcpLock } from "../lib/mcp-state.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);

function takeFlag(name) {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  const value = argv[i + 1];
  argv.splice(i, value && !value.startsWith("--") ? 2 : 1);
  return value ?? true;
}
function takeSwitch(name) {
  const i = argv.indexOf(name);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
}

const rootDir = takeFlag("--root") ?? os.homedir();
const repoDir = takeFlag("--repo") ?? path.resolve(here, "..");
const asJson = takeSwitch("--json");
const pruneUntracked = takeSwitch("--prune-untracked");
const dryRun = takeSwitch("--dry-run");
const checkOnly = takeSwitch("--check");
const updateName = takeFlag("--update");
const command = argv[0];

const ui = {
  error: (m) => console.error(`error   ${m}`),
  warn: (m) => console.error(`warning ${m}`),
  info: (m) => console.log(`info    ${m}`),
  plain: (m) => console.log(m),
};

function load() {
  return loadConfig(repoDir, rootDir);
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function cmdPlan() {
  const cfg = load();
  const plan = buildPlan(cfg);
  const counts = plan.actions.reduce((acc, a) => {
    acc[a.kind] = (acc[a.kind] ?? 0) + 1;
    return acc;
  }, {});
  if (asJson) {
    const addedSkills = plan.actions.filter((a) => a.kind === "link" || a.kind === "relink").length;
    const removedSkills = plan.actions.filter((a) => a.kind === "unlink").length;
    const writesOf = (kind) => plan.actions.filter((a) => a.kind === "write" && a.artifact === kind).length;
    console.log(
      JSON.stringify(
        {
          ok: plan.desired.errors.length === 0 && plan.conflicts.length === 0,
          skills: { added: addedSkills, removed: removedSkills, unchanged: Math.max(0, plan.desired.skills.size - addedSkills) },
          agents: { changed: writesOf("agent") },
          instructions: { changed: writesOf("instructions") },
          config: { changed: plan.mcp.actions.filter((a) => a.before !== a.content).length },
          mcpActions: plan.mcp.actions.flatMap((a) => a.ops),
          removedMcpServers: plan.mcp.actions.flatMap((a) => a.ops.filter((op) => op.kind === "remove").map((op) => op.name)),
          untracked: plan.untracked,
          broken: plan.broken,
          conflicts: plan.conflicts,
          errors: plan.desired.errors,
          warnings: plan.desired.warnings,
        },
        null,
        2,
      ),
    );
  } else {
    for (const [kind, n] of Object.entries(counts).sort()) ui.plain(`  ${kind.padEnd(7)} ${n}`);
    for (const a of plan.actions) if (a.reason) ui.plain(`  ${a.kind} ${a.path} — ${a.reason}`);
    for (const op of plan.mcp.actions.flatMap((a) => a.ops)) ui.plain(`  mcp ${op.agent} ${op.kind} ${op.name} — ${op.path}`);
    for (const u of plan.untracked) ui.plain(`  untracked ${u}`);
    for (const l of plan.legacy) ui.plain(`  legacy    ${l} (остатки старого инструмента, ничего не делает)`);
    for (const c of plan.conflicts) ui.plain(`  conflict  ${c.path} — ${c.reason}`);
    for (const e of plan.desired.errors) ui.error(e);
    for (const w of plan.desired.warnings) ui.warn(w);
    if (plan.actions.length === 0 && plan.untracked.length === 0 && plan.conflicts.length === 0) ui.plain("всё соответствует репозиторию");
  }
  process.exitCode = plan.desired.errors.length || plan.conflicts.length ? 1 : 0;
}

function cmdApply() {
  if (!dryRun) return withMcpLock(repoDir, () => { recoverMcp(repoDir); return executeApply(true); });
  return executeApply(false);
}

function executeApply(lockHeld) {
  const cfg = load();
  const plan = buildPlan(cfg);
  if (plan.desired.errors.length || plan.conflicts.length) {
    for (const e of plan.desired.errors) ui.error(e);
    for (const c of plan.conflicts) ui.error(`конфликт: ${c.path} — ${c.reason}`);
    ui.error("apply отменён: сначала устрани ошибки (конфликты скиллов — `migrate`)");
    process.exitCode = 1;
    return;
  }
  for (const warning of plan.desired.warnings) ui.warn(warning);
  const manifest = readManifest(cfg.repoDir);
  if (dryRun) {
    for (const a of plan.actions) ui.plain(`  would ${a.kind} ${a.path}`);
    return;
  }
  const updated = applyPlan(cfg, plan, manifest, (m) => logLine(m), lockHeld);
  if (pruneUntracked && plan.untracked.length) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dir = path.join(rootDir, ".agent-toolkit-trash", stamp);
    fs.mkdirSync(dir, { recursive: true });
    for (const u of plan.untracked) {
      const mountKey = path.relative(rootDir, path.dirname(u)).split(path.sep).join("-");
      const dest = path.join(dir, `${mountKey}-${path.basename(u)}`);
      try {
        fs.renameSync(u, dest);
      } catch {
        fs.cpSync(u, dest, { recursive: true });
        fs.rmSync(u, { recursive: true, force: true });
      }
      logLine(`pruned       ${u} -> ${dest}`);
    }
  }
  ui.plain(`applied: ${plan.actions.length} действий, манифест ${path.relative(rootDir, path.join(repoDir, ".state", "applied.json"))}`);
  void updated;
}

let quiet = false;
function logLine(m) {
  if (!quiet) console.log(`  ${m}`);
}

function cmdMigrate() {
  const cfg = load();
  const { moves, errors } = migratePlan(cfg);
  if (errors.length) {
    for (const error of errors) ui.error(error);
    process.exitCode = 1;
    return;
  }
  if (moves.length === 0) {
    ui.plain("нечего переносить: реальных каталогов на месте объявленных скиллов нет");
    return;
  }
  for (const m of moves) ui.plain(`  ${m.id}: ${m.from} -> trash, затем ссылка на ${m.source}`);
  if (dryRun) return;
  const res = applyMigrate(cfg, moves, (m) => logLine(m));
  ui.plain(`перенесено в ${res.dir}`);
  if (res.failed.length) {
    for (const f of res.failed) ui.error(f);
    process.exitCode = 1;
  }
}

function cmdDoctor() {
  const cfg = load();
  const plan = buildPlan(cfg);
  const errors = [...plan.desired.errors];
  const warnings = [...plan.desired.warnings];
  const infos = [];

  for (const b of plan.broken) errors.push(`битая ссылка: ${b}`);
  for (const c of plan.conflicts) errors.push(`конфликт: ${c.path} — ${c.reason}`);
  for (const u of plan.untracked) warnings.push(`untracked: ${u}`);
  for (const l of plan.legacy) warnings.push(`legacy: ${l} (остатки старого инструмента)`);

  const retiredArtifacts = new Set(plan.actions.filter((action) => action.kind === "forget" && action.artifact).map((action) => action.path));
  for (const [abs, item] of Object.entries(plan.manifest.items ?? {})) {
    if (retiredArtifacts.has(abs)) continue;
    if (item.kind === "skill") {
      if (!exists(abs)) errors.push(`пропала ссылка из манифеста: ${abs}`);
      else if (isLink(abs) && item.target && path.resolve(linkTarget(abs)) !== path.resolve(item.target)) errors.push(`ссылка указывает не туда: ${abs}`);
    } else if (item.hash) {
      if (!exists(abs)) errors.push(`пропал сгенерированный файл: ${abs}`);
      else if (hashFile(abs) !== item.hash) {
        const desired = plan.desired.rendered.find((r) => path.resolve(r.abs) === path.resolve(abs));
        if (desired && sha1(desired.content) === hashFile(abs)) infos.push(`сгенерированный файл обновится при apply: ${abs}`);
        else warnings.push(`сгенерированный файл правили руками (будет перезаписан): ${abs}`);
      }
    }
  }

  const vendorFile = path.join(repoDir, "vendor.yaml");
  if (exists(vendorFile)) {
    const vs = YAML.parse(fs.readFileSync(vendorFile, "utf8"))?.sources ?? {};
    for (const [name, src] of Object.entries(vs)) {
      const clone = path.join(repoDir, ".state", "clones", name);
      const vendorDir = path.join(repoDir, "vendor", name);
      if (!isDir(vendorDir)) warnings.push(`vendor "${name}": каталог vendor/ не материализован (запусти vendor)`);
      else for (const rel of findPluginRootPaths(vendorDir)) errors.push(`vendor "${name}": ${rel} ссылается на \${CLAUDE_PLUGIN_ROOT} — вне плагина путь не работает (перезапусти vendor)`);
      if (!isDir(clone)) {
        warnings.push(`vendor "${name}" не получен (запусти vendor)`);
        continue;
      }
      try {
        const head = git(["rev-parse", "HEAD"], clone);
        if (src.ref && head !== src.ref) errors.push(`vendor "${name}": HEAD ${head.slice(0, 8)} != ref ${String(src.ref).slice(0, 8)}`);
      } catch {
        warnings.push(`vendor "${name}": не удалось прочитать HEAD`);
      }
    }
  }

  if (plan.actions.length > 0) warnings.push(`${plan.actions.length} отличий от репозитория — запусти plan/apply`);

  const code = errors.length ? 1 : 0;
  if (asJson) {
    console.log(JSON.stringify({ ok: code === 0, errors, warnings, infos, counts: { skills: plan.desired.skills.size, agents: plan.desired.agents.size, sources: Object.keys(cfg.sources).filter((n) => cfg.sources[n].enabled) } }, null, 2));
  } else {
    ui.plain(`agent-toolkit ${repoTags(repoDir)}, skills ${plan.desired.skills.size}, agents ${plan.desired.agents.size}, sources: ${Object.keys(cfg.sources).filter((n) => cfg.sources[n].enabled).join(", ")}`);
    for (const e of errors) ui.error(e);
    for (const w of warnings) ui.warn(w);
    for (const i of infos) ui.info(i);
    if (code === 0 && warnings.length === 0) ui.plain("ok");
  }
  process.exitCode = code;
}

function resolveRemoteHead(clone) {
  for (const ref of ["refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master"]) {
    try {
      return git(["rev-parse", ref], clone);
    } catch {
    }
  }
  throw new Error("не удалось определить ветку по умолчанию в апстриме");
}

function validateVendorEntry(name, src) {
  const errors = [];
  const warnings = [];
  if (!src.repo) errors.push(`vendor "${name}": не задан repo`);
  if (!src.ref) errors.push(`vendor "${name}": не задан ref`);
  else if (!/^[0-9a-f]{40}$/i.test(String(src.ref))) {
    if (/^[0-9a-f]{7,39}$/i.test(String(src.ref))) errors.push(`vendor "${name}": ref должен быть полным 40-символьным SHA`);
    else warnings.push(`vendor "${name}": ref "${src.ref}" — не SHA; будет зафиксирован разрешённый SHA`);
  }
  for (const rel of src.paths ?? []) {
    const parts = String(rel).split(/[\\/]/);
    if (path.isAbsolute(rel) || parts.includes("..")) errors.push(`vendor "${name}": path "${rel}" должен быть относительным и без ".."`);
  }
  if (!(src.paths ?? []).length) warnings.push(`vendor "${name}": пустой paths — ничего не будет скопировано`);
  return { errors, warnings };
}

function materializeSource(name, src, options = {}) {
  const clone = path.join(repoDir, ".state", "clones", name);
  fs.mkdirSync(path.dirname(clone), { recursive: true });
  if (!isDir(path.join(clone, ".git"))) {
    fs.rmSync(clone, { recursive: true, force: true });
    execFileSync("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", src.repo, clone], { stdio: "inherit" });
  }
  if (options.update) {
    git(["fetch", "--quiet", "origin"], clone);
    git(["checkout", "--quiet", "--detach", resolveRemoteHead(clone)], clone);
  } else {
    if (src.ref) {
      try {
        git(["fetch", "--quiet", "origin", String(src.ref)], clone);
      } catch {
        // ref мог быть уже получен ранее
      }
      git(["checkout", "--quiet", "--detach", String(src.ref)], clone);
    } else {
      git(["checkout", "--quiet", "HEAD"], clone);
    }
  }
  const head = git(["rev-parse", "HEAD"], clone);
  const outDir = path.join(repoDir, "vendor", name);
  const tmpDir = path.join(repoDir, "vendor", `.tmp-${name}-${process.pid}`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  let rewritten = [];
  try {
    for (const rel of src.paths ?? []) {
      const sourceDir = path.join(clone, rel);
      if (!isDir(sourceDir)) throw new Error(`vendor "${name}": нет пути ${rel} в ${src.repo} (ref ${head.slice(0, 8)})`);
      fs.cpSync(sourceDir, path.join(tmpDir, path.basename(rel)), { recursive: true });
    }
    rewritten = normalizeVendoredSkillPaths(tmpDir);
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.renameSync(tmpDir, outDir);
  } catch (e) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw e;
  }
  return { clone, outDir, head, rewritten };
}

function pinRef(name, head) {
  const vendorFile = path.join(repoDir, "vendor.yaml");
  const text = fs.readFileSync(vendorFile, "utf8");
  const re = new RegExp(`(\\n  ${name}:\\n(?:    .*\\n)*?    ref: )([^\\n]+)`);
  if (!re.test(text)) {
    ui.warn(`${name}: не удалось обновить ref автоматически, поправь vendor.yaml вручную`);
    return false;
  }
  fs.writeFileSync(vendorFile, text.replace(re, `$1${head}`), "utf8");
  return true;
}

function cmdVendor() {
  const vendorFile = path.join(repoDir, "vendor.yaml");
  if (!exists(vendorFile)) {
    ui.error("нет vendor.yaml");
    process.exitCode = 1;
    return;
  }
  const doc = YAML.parse(fs.readFileSync(vendorFile, "utf8"))?.sources ?? {};
  const names = updateName && updateName !== true ? [updateName] : Object.keys(doc);

  const problems = [];
  for (const name of names) {
    const src = doc[name];
    if (!src) {
      problems.push(`нет источника "${name}" в vendor.yaml`);
      continue;
    }
    const { errors, warnings } = validateVendorEntry(name, src);
    for (const w of warnings) ui.warn(w);
    problems.push(...errors);
  }
  if (problems.length) {
    for (const p of problems) ui.error(p);
    process.exitCode = 1;
    return;
  }

  for (const name of names) {
    const src = doc[name];
    const { head, rewritten } = materializeSource(name, src, { update: Boolean(updateName) });

    if (checkOnly) {
      const clone = path.join(repoDir, ".state", "clones", name);
      git(["fetch", "--quiet", "origin"], clone);
      const remote = resolveRemoteHead(clone);
      if (remote === head) ui.plain(`${name}: актуален (${head.slice(0, 8)})`);
      else ui.plain(`${name}: в апстриме новее ${remote.slice(0, 8)} (закреплён ${head.slice(0, 8)}) — обновить: vendor --update ${name}`);
      continue;
    }

    if (updateName) {
      if (pinRef(name, head)) ui.plain(`${name}: ref обновлён на ${head.slice(0, 8)}`);
    } else if (!/^[0-9a-f]{40}$/i.test(String(src.ref))) {
      if (pinRef(name, head)) ui.plain(`${name}: ref "${src.ref}" зафиксирован как SHA ${head.slice(0, 8)}`);
    } else {
      ui.plain(`${name}: получен ${head.slice(0, 8)}`);
    }
    if (rewritten.length) ui.plain(`${name}: плагинные пути приведены к каталогу скилла — ${rewritten.join(", ")}`);
  }
}

const SCAN_SKIP = new Set([".git", "node_modules", "vendor", "lab", ".state"]);

function loadPatterns() {
  const files = ["leak-patterns.txt", "leak-patterns.local.txt"];
  const patterns = [];
  const ignore = [];
  const used = [];
  for (const f of files) {
    const p = path.join(repoDir, f);
    if (!exists(p)) continue;
    used.push(f);
    for (const raw of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (line.startsWith("ignore:")) ignore.push(line.slice(7).trim());
      else patterns.push(line);
    }
  }
  if (used.length === 0) throw new Error("нет leak-patterns.txt: без него проверка не работает");
  return { patterns, ignore, used };
}

function leakFiles() {
  try {
    const out = execFileSync("git", ["-C", repoDir, "ls-files", "-co", "--exclude-standard", "-z"], { encoding: "buffer" });
    return out
      .toString("utf8")
      .split("\0")
      .filter(Boolean)
      .map((f) => path.join(repoDir, f));
  } catch {
    return null;
  }
}

function cmdLeak() {
  const { patterns, ignore, used } = loadPatterns();
  const regexes = patterns.map((p) => new RegExp(p, "i"));
  const skipFiles = new Set(used.map((f) => path.join(repoDir, f)));
  const hits = [];

  // Проверяем ровно то, что попадёт в git: .gitignore исключает машинные файлы,
  // в которых внутренние имена — норма.
  const listed = leakFiles();
  const files = [];
  if (listed) {
    files.push(...listed);
  } else {
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (SCAN_SKIP.has(e.name) || e.name.startsWith(".")) continue;
          walk(p);
        } else if (e.isFile()) {
          files.push(p);
        }
      }
    };
    walk(repoDir);
  }

  for (const p of files) {
    if (skipFiles.has(p)) continue;
    const rel = path.relative(repoDir, p).split(path.sep).join("/");
    if (path.basename(p).toLowerCase() === ".env") {
      if (listed) hits.push({ file: rel, line: "локальный файл переменных попал в список Git" });
      continue;
    }
    if (ignore.some((i) => rel === i || rel.startsWith(i.replace(/\/$/, "") + "/"))) continue;
    let buf;
    try {
      buf = fs.readFileSync(p);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    for (const line of buf.toString("utf8").split(/\r?\n/)) {
      for (const re of regexes) if (re.test(line)) hits.push({ file: rel, line: line.trim().slice(0, 160) });
    }
  }

  if (hits.length === 0) {
    ui.plain(`leak: чисто (${patterns.length} паттернов из ${used.join(", ")}, файлов: ${files.length})`);
    return;
  }
  for (const h of hits) ui.error(`${h.file}: ${h.line}`);
  process.exitCode = 1;
}

const PROMOTE_TYPES = { skills: "skills", agents: "agents", instructions: "instructions" };

function cmdPromote() {
  const arg = argv[1];
  if (!arg || !arg.includes("/")) {
    ui.error("использование: promote <skills|agents|instructions>/<name>");
    process.exitCode = 1;
    return;
  }
  const [type, name] = arg.split("/");
  const sub = PROMOTE_TYPES[type];
  if (!sub) {
    ui.error(`неизвестный тип "${type}", допустимо: ${Object.keys(PROMOTE_TYPES).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const from = path.join(repoDir, "lab", sub, name);

  if (type === "instructions") {
    if (!name.endsWith(".md")) {
      ui.error(`фрагмент инструкций должен быть файлом .md, получено "${name}"`);
      process.exitCode = 1;
      return;
    }
    if (!exists(from) || !fs.statSync(from).isFile()) {
      ui.error(`нет файла ${path.relative(repoDir, from)}`);
      process.exitCode = 1;
      return;
    }
  }

  let targetName = name;
  if (type === "instructions" && !/^\d+-/.test(name)) {
    const dir = path.join(repoDir, "instructions");
    const nums = (isDir(dir) ? fs.readdirSync(dir) : [])
      .map((f) => Number((f.match(/^(\d+)-/) ?? [])[1]))
      .filter((n) => !Number.isNaN(n));
    const next = (nums.length ? Math.max(...nums) : 0) + 10;
    targetName = `${String(next).padStart(2, "0")}-${name}`;
  }
  const to = path.join(repoDir, sub, targetName);
  if (!exists(from)) {
    ui.error(`нет ${path.relative(repoDir, from)}`);
    process.exitCode = 1;
    return;
  }
  if (exists(to)) {
    ui.error(`${path.relative(repoDir, to)} уже существует — переименуй или удали вручную`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  ui.plain(`перенесено: lab/${sub}/${name} -> ${path.relative(repoDir, to)}`);
  ui.plain(`дальше: npm run apply, затем commit "feat(skills): add ${targetName}"`);
}

function cmdInstallHooks() {
  try {
    git(["config", "core.hooksPath", "hooks"], repoDir);
    ui.plain("hooks подключены (core.hooksPath = hooks)");
  } catch (e) {
    ui.error(`не удалось: ${e.message}`);
    process.exitCode = 1;
  }
}

const commands = {
  plan: cmdPlan,
  apply: cmdApply,
  migrate: cmdMigrate,
  doctor: cmdDoctor,
  vendor: cmdVendor,
  leak: cmdLeak,
  promote: cmdPromote,
  "install-hooks": cmdInstallHooks,
};

if (!command || !commands[command]) {
  console.error(`использование: agent-toolkit <${Object.keys(commands).join("|")}> [--root <dir>] [--repo <dir>] [--json] [--dry-run] [--prune-untracked] [--check] [--update <name>]`);
  process.exitCode = command ? 1 : 0;
} else {
  try {
    commands[command]();
  } catch (e) {
    ui.error(e.message);
    process.exitCode = 1;
  }
}
