import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { exists, isDir, isLink, linkTarget, hashFile, sha1, buildDesired, buildDesiredSkills } from "./core.mjs";
import { buildMcpPlan } from "./mcp-plan.mjs";
import { assertNoPendingMcpJournal, createMcpKey, mcpFingerprint, readMcpKey, recoverMcp, withMcpLock, writeMcpTransaction } from "./mcp-state.mjs";

export const stateDir = (repoDir) => path.join(repoDir, ".state");
export const manifestPath = (repoDir) => path.join(stateDir(repoDir), "applied.json");
export const trashRoot = (rootDir) => path.join(rootDir, ".agent-toolkit-trash");

export function readManifest(repoDir) {
  const p = manifestPath(repoDir);
  if (!exists(p)) return { items: {} };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    throw new Error(`повреждён манифест ${p}; восстанови его из резервной копии`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.items || typeof parsed.items !== "object" || Array.isArray(parsed.items)) {
    throw new Error(`некорректный манифест ${p}; восстанови его из резервной копии`);
  }
  return parsed;
}

export function writeManifest(repoDir, manifest) {
  fs.mkdirSync(stateDir(repoDir), { recursive: true });
  const tmp = manifestPath(repoDir) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), "utf8");
  fs.renameSync(tmp, manifestPath(repoDir));
}

export function repoTags(repoDir) {
  try {
    const tag = execFileSync("git", ["-C", repoDir, "describe", "--tags", "--always"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return tag;
  } catch {
    return "—";
  }
}

export function buildPlan(cfg) {
  assertNoPendingMcpJournal(cfg.repoDir);
  const desired = buildDesired(cfg);
  const manifest = readManifest(cfg.repoDir);
  const mcp = buildMcpPlan(cfg, desired.chosen, manifest);
  desired.errors.push(...mcp.errors);
  desired.warnings.push(...mcp.warnings);
  const actions = [];
  const untracked = [];
  const conflicts = [...mcp.conflicts];
  const broken = [];
  const legacy = [];

  for (const entry of mcp.actions) actions.push({ kind: "mcp", path: entry.path, agent: entry.agent, entry });

  const activePaths = new Set(Object.values(cfg.targets).flatMap(({ instructions, config }) =>
    [instructions, config].filter(Boolean).map((file) => path.resolve(file))));
  const retiredArtifacts = new Set();
  for (const [abs, item] of Object.entries(manifest.items ?? {})) {
    const name = path.basename(abs);
    const legacyAgent = item.kind === "agent" && name.startsWith("agent-toolkit-") && name.endsWith(".yaml");
    const retiredTarget = (item.kind === "instructions" || item.kind === "config") && !activePaths.has(path.resolve(abs));
    if (!legacyAgent && !retiredTarget) continue;
    retiredArtifacts.add(abs);
    actions.push({ kind: "forget", path: abs, artifact: item.kind, reason: "цель больше не управляется" });
  }

  const sourceRoots = Object.values(cfg.sources)
    .filter((s) => s.enabled && s.abs)
    .map((s) => path.resolve(s.abs));
  const insideSource = (target) => Boolean(target) && sourceRoots.some((root) => path.resolve(target).startsWith(root + path.sep));

  for (const mount of cfg.mounts) {
    const mounted = desired.skillsByMount.get(mount.abs);
    if (!isDir(mount.abs)) actions.push({ kind: "mkdir", path: mount.abs });
    const entries = isDir(mount.abs) ? fs.readdirSync(mount.abs) : [];
    for (const entry of entries) {
      if (entry.startsWith(".")) {
        legacy.push(path.join(mount.abs, entry));
        continue;
      }
      const p = path.join(mount.abs, entry);
      const want = mounted.get(entry);
      const excluded = !want && desired.skills.has(entry);
      if (isLink(p)) {
        const target = linkTarget(p);
        const resolved = target ? path.resolve(path.dirname(p), target) : null;
        const alive = resolved && exists(resolved);
        const tracked = manifest.items?.[p];
        const trackedTarget = tracked?.kind === "skill" && tracked.target && path.resolve(tracked.target);
        const owned = excluded ? trackedTarget === resolved : Boolean(tracked);
        if (!alive) {
          broken.push(p);
          if (want) actions.push({ kind: "relink", path: p, target: want.dir, source: want.source, reason: "битая ссылка" });
          else actions.push({ kind: "unlink", path: p, reason: "битая ссылка" });
        } else if (want) {
          if (path.resolve(want.dir) !== resolved) actions.push({ kind: "relink", path: p, target: want.dir, source: want.source, reason: "сменился источник" });
        } else if (insideSource(resolved) || owned) {
          const reason = excluded ? "скилл исключён из точки монтирования" : "источник больше не объявляет скилл";
          actions.push({ kind: "unlink", path: p, reason });
        } else {
          untracked.push(p);
        }
      } else if (want) {
        conflicts.push({ path: p, reason: "реальный каталог на месте объявленного скилла — нужен migrate" });
      } else {
        untracked.push(p);
      }
    }
    for (const [id, skill] of mounted) {
      const p = path.join(mount.abs, id);
      if (!exists(p)) actions.push({ kind: "link", path: p, target: skill.dir, source: skill.source });
    }
  }

  const untrackedPaths = new Set(untracked);
  for (const [abs, item] of Object.entries(manifest.items ?? {})) {
    const mounted = desired.skillsByMount.get(path.dirname(abs));
    const id = path.basename(abs);
    if (item.kind !== "skill" || !mounted || mounted.has(id) || !desired.skills.has(id)) continue;
    if (!isLink(abs) || untrackedPaths.has(abs)) {
      actions.push({ kind: "forget", path: abs, reason: "скилл исключён из точки монтирования" });
    }
  }

  for (const r of desired.rendered) {
    const current = hashFile(r.abs);
    const want = sha1(r.content);
    if (current !== want) {
      actions.push({
        kind: "write",
        path: r.abs,
        content: r.content,
        artifact: r.kind,
        agent: r.agent,
        source: r.source,
      });
    }
  }

  for (const [abs, item] of Object.entries(manifest.items ?? {})) {
    if (item.kind !== "agent" || retiredArtifacts.has(abs)) continue;
    if (!exists(abs)) continue;
    const wanted = desired.rendered.some((r) => path.resolve(r.abs) === path.resolve(abs));
    if (!wanted) actions.push({ kind: "delete", path: abs, reason: "субагент больше не объявлен" });
  }

  return { desired, actions, untracked, conflicts, broken, legacy, manifest, mcp };
}

function ensureParent(p) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
}

function makeLink(target, link) {
  const type = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(target, link, type);
}

function removeLink(p) {
  try {
    fs.unlinkSync(p);
  } catch {
    fs.rmdirSync(p);
  }
}

export function applyPlan(cfg, plan, manifest, log, lockHeld = false) {
  if (!lockHeld) return withMcpLock(cfg.repoDir, () => { recoverMcp(cfg.repoDir); return applyPlan(cfg, plan, manifest, log, true); });
  if (plan.desired.errors.length || plan.conflicts.length) throw new Error("apply отменён: план содержит ошибки или конфликты");
  for (const entry of plan.mcp.actions) {
    const current = exists(entry.path) ? fs.readFileSync(entry.path, "utf8") : null;
    if ((current !== null) !== entry.existed || (current !== null && current !== entry.before)) throw new Error(`${entry.agent} MCP: конфигурация изменилась после plan`);
  }

  const working = { ...manifest, items: { ...(manifest.items ?? {}) } };

  for (const action of plan.actions) {
    switch (action.kind) {
      case "mcp": {
        const entry = action.entry;
        const key = readMcpKey(cfg.repoDir, working.mcpOwnership) ?? createMcpKey(cfg.repoDir);
        const ownership = Object.fromEntries(Object.entries(entry.records).map(([id, record]) => [id, {
          version: 1, managed: mcpFingerprint(key, record.managed), full: mcpFingerprint(key, record.full),
        }]));
        let backup = null;
        if (entry.content !== entry.before) {
          ensureParent(entry.path);
          if (entry.existed) {
            const dir = path.join(trashRoot(cfg.rootDir), new Date().toISOString().replace(/[:.]/g, "-"));
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            backup = path.join(dir, `${entry.agent}-${path.basename(entry.path)}`);
            fs.writeFileSync(backup, fs.readFileSync(entry.path), { flag: "wx", mode: 0o600 });
            try { fs.chmodSync(trashRoot(cfg.rootDir), 0o700); fs.chmodSync(dir, 0o700); fs.chmodSync(backup, 0o600); } catch (e) { if (process.platform !== "win32") throw e; }
          }
        }
        const next = { ...working, items: { ...working.items }, mcpOwnership: { ...(working.mcpOwnership ?? {}), [entry.identity]: ownership } };
        if (next.items[entry.path]?.kind === "config") delete next.items[entry.path];
        const previous = exists(manifestPath(cfg.repoDir)) ? working : null;
        writeMcpTransaction(cfg.repoDir, entry, previous, next, backup);
        working.items = next.items;
        working.mcpOwnership = next.mcpOwnership;
        log(`managed MCP  ${entry.path}`);
        break;
      }
      case "mkdir":
        fs.mkdirSync(action.path, { recursive: true });
        log(`created dir  ${action.path}`);
        break;
      case "unlink":
        removeLink(action.path);
        delete working.items[action.path];
        log(`unlinked     ${action.path} (${action.reason})`);
        break;
      case "forget":
        delete working.items[action.path];
        log(`unmanaged    ${action.path} (${action.reason})`);
        break;
      case "relink":
        removeLink(action.path);
        makeLink(action.target, action.path);
        working.items[action.path] = { kind: "skill", target: action.target };
        log(`relinked     ${action.path}`);
        break;
      case "link":
        ensureParent(action.path);
        makeLink(action.target, action.path);
        working.items[action.path] = { kind: "skill", target: action.target, source: action.source };
        log(`linked       ${action.path}`);
        break;
      case "write": {
        ensureParent(action.path);
        fs.writeFileSync(action.path, action.content, "utf8");
        working.items[action.path] = { kind: action.artifact, hash: sha1(action.content), source: action.source };
        log(`written      ${action.path}`);
        break;
      }
      case "delete":
        fs.unlinkSync(action.path);
        delete working.items[action.path];
        log(`deleted      ${action.path} (${action.reason})`);
        break;
    }
    writeManifest(cfg.repoDir, working);
  }

  // Усыновляем ссылки, поставленные нами ранее (в т.ч. после потери манифеста).
  for (const mount of cfg.mounts) {
    if (!isDir(mount.abs)) continue;
    const mounted = plan.desired.skillsByMount.get(mount.abs);
    for (const entry of fs.readdirSync(mount.abs)) {
      if (entry.startsWith(".")) continue;
      const want = mounted.get(entry);
      const p = path.join(mount.abs, entry);
      if (!want || !isLink(p)) continue;
      const target = linkTarget(p);
      if (target && path.resolve(target) === path.resolve(want.dir)) {
        working.items[p] = { kind: "skill", target: want.dir, source: want.source };
      }
    }
  }

  working.appliedAt = new Date().toISOString();
  working.tree = repoTags(cfg.repoDir);
  writeManifest(cfg.repoDir, working);
  return working;
}

export function migratePlan(cfg) {
  const { skillsByMount, errors } = buildDesiredSkills(cfg);
  const moves = [];
  if (errors.length) return { moves, errors };
  for (const [mount, skills] of skillsByMount) {
    if (!isDir(mount)) continue;
    const key = path.relative(cfg.rootDir, mount).split(path.sep).join("-");
    for (const id of fs.readdirSync(mount)) {
      if (id.startsWith(".")) continue;
      const skill = skills.get(id);
      if (!skill) continue;
      const from = path.join(mount, id);
      if (isDir(from) && !isLink(from)) moves.push({ from, id, source: skill.source, target: skill.dir, key });
    }
  }
  return { moves, errors };
}

export function applyMigrate(cfg, moves, log) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(trashRoot(cfg.rootDir), stamp);
  fs.mkdirSync(dir, { recursive: true });
  const failed = [];
  for (const move of moves) {
    const dest = path.join(dir, `${move.key}-${move.source}-${move.id}`);
    try {
      moveDir(move.from, dest);
      makeLink(move.target, move.from);
      log(`archived     ${move.from} -> ${dest}`);
      log(`linked       ${move.from}`);
    } catch (e) {
      failed.push(`${move.from}: ${e.code ?? e.message}`);
    }
  }
  return { dir, failed };
}

// rename может упасть с EPERM, если каталог кто-то держит (антивирус, редактор, агент).
function moveDir(from, to) {
  try {
    fs.renameSync(from, to);
    return;
  } catch (e) {
    if (e.code !== "EPERM" && e.code !== "EBUSY" && e.code !== "EXDEV" && e.code !== "ENOTEMPTY") throw e;
  }
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
  fs.rmSync(from, { recursive: true, force: true });
}
