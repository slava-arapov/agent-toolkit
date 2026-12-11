import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";

export const sha1 = (buf) => crypto.createHash("sha1").update(buf).digest("hex");

export const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
export const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
export const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
export const linkTarget = (p) => {
  try {
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
};
export const hashFile = (p) => {
  try {
    return sha1(fs.readFileSync(p));
  } catch {
    return null;
  }
};

export function resolvePath(p, repoDir, rootDir) {
  if (p === null || p === undefined) return null;
  if (p === "~") return rootDir;
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(rootDir, p.slice(2));
  if (path.isAbsolute(p)) return p;
  return path.resolve(repoDir, p);
}

// Стандартная раскладка источника: skills/, agents/, instructions/, mcp/servers/.
// Явный ключ нужен, только если раскладка отличается.
const STANDARD_LAYOUT = { skills: "skills", agents: "agents", instructions: "instructions", mcp: "mcp/servers" };

function withStandardLayout(source, abs) {
  const result = { ...source };
  for (const [key, fallback] of Object.entries(STANDARD_LAYOUT)) {
    if (result[key] !== undefined) continue;
    result[key] = isDir(path.resolve(abs, fallback)) ? fallback : null;
  }
  return result;
}

export function loadConfig(repoDir, rootDir) {
  const basePath = path.join(repoDir, "sources.yaml");
  if (!exists(basePath)) throw new Error(`нет файла конфигурации: ${basePath}`);
  const base = YAML.parse(fs.readFileSync(basePath, "utf8")) ?? {};
  const localPath = path.join(repoDir, "agent-toolkit.local.yaml");
  const local = exists(localPath) ? (YAML.parse(fs.readFileSync(localPath, "utf8")) ?? {}) : {};
  const errors = [];

  const declared = Object.keys(base.sources ?? {});
  const extra = Object.keys(local.sources ?? {});
  const baseOrder = base.order ?? declared;
  const localOrder = local.order ?? extra;
  const order = [...baseOrder, ...localOrder, ...extra].filter((name, i, all) => all.indexOf(name) === i);
  for (const name of declared) {
    if (!baseOrder.includes(name)) errors.push(`источник "${name}" объявлен, но отсутствует в order — добавь его, иначе он молча игнорируется`);
  }
  for (const name of [...baseOrder, ...localOrder]) {
    if (!declared.includes(name) && !extra.includes(name)) errors.push(`order содержит "${name}", но такого источника нет в sources`);
  }

  const sources = {};
  for (const name of order) {
    if (!declared.includes(name) && !extra.includes(name)) continue;
    const s = { ...(base.sources?.[name] ?? {}), ...(local.sources?.[name] ?? {}) };
    if (s.enabled === false) {
      sources[name] = { ...s, enabled: false, abs: null };
      continue;
    }
    if (s.path == null) {
      errors.push(`источник "${name}" включён, но path не задан (задай в agent-toolkit.local.yaml)`);
      sources[name] = { ...s, enabled: true, abs: null };
      continue;
    }
    const abs = resolvePath(String(s.path), repoDir, rootDir);
    if (s.required && !isDir(abs)) errors.push(`обязательный источник "${name}" недоступен: ${abs}`);
    sources[name] = { ...withStandardLayout(s, abs), enabled: true, abs };
  }

  const targets = {};
  for (const [agent, t0] of Object.entries(base.targets ?? {})) {
    if (!Object.hasOwn(AGENT_BLOCK_KEYS, agent)) {
      errors.push(`targets: неизвестный агент "${agent}"`);
      continue;
    }
    const t = { ...t0, ...(local.targets?.[agent] ?? {}) };
    targets[agent] = {
      agents: resolvePath(t.agents, repoDir, rootDir),
      instructions: resolvePath(t.instructions, repoDir, rootDir),
      config: t.config ? resolvePath(t.config, repoDir, rootDir) : null,
    };
  }

  const mounts = (base.mounts ?? []).map((m) => ({ ...m, abs: path.resolve(resolvePath(m.path, repoDir, rootDir)) }));
  for (const m of mounts) {
    if (m.agents !== undefined && !Array.isArray(m.agents)) {
      errors.push(`mount "${m.path}": agents должен быть списком`);
      continue;
    }
    for (const agent of m.agents ?? []) {
      if (typeof agent !== "string" || !Object.hasOwn(targets, agent)) {
        errors.push(`mount "${m.path}" ссылается на агента "${String(agent)}", для которого нет targets`);
      }
    }
  }
  return {
    repoDir,
    rootDir,
    order,
    sources,
    targets,
    mounts,
    skillTargets: base.skillTargets,
    errors,
    localPath,
    basePath,
    mcpSelection: Array.isArray(local.mcp) ? local.mcp : null,
  };
}

export function splitFrontmatter(text) {
  const clean = text.replace(/^\uFEFF/, "");
  const m = clean.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { fm: {}, body: clean, error: null };
  try {
    return { fm: YAML.parse(m[1]) ?? {}, body: m[2], error: null };
  } catch (e) {
    return { fm: {}, body: m[2], error: e.message };
  }
}

const INVALID_PATH_CHARS = /[<>:"|?*\u0000-\u001f]/;

const SKIP_DIRS = new Set([".git", "node_modules", ".state", "vendor", "lab"]);

function collectSkillDirs(dir, depth, out) {
  if (!isDir(dir) || depth < 0) return out;
  if (exists(path.join(dir, "SKILL.md"))) {
    out.push(dir);
    return out;
  }
  if (depth === 0) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    collectSkillDirs(path.join(dir, e.name), depth - 1, out);
  }
  return out;
}

export function scanSkills(cfg) {
  const found = new Map();
  const errors = [];
  const warnings = [];
  for (const name of cfg.order) {
    const s = cfg.sources[name];
    if (!s || !s.enabled || !s.abs || !isDir(s.abs)) continue;
    const baseDir = s.skills ? path.resolve(s.abs, s.skills) : s.abs;
    const depth = s.skills ? 1 : 2;
    for (const dir of collectSkillDirs(baseDir, depth, [])) {
      const id = path.basename(dir);
      if (INVALID_PATH_CHARS.test(id)) {
        errors.push(`"${id}": недопустимые для путей символы в имени каталога скилла`);
        continue;
      }
      if (!found.has(id)) found.set(id, []);
      found.get(id).push({ source: name, dir });
      const parsed = splitFrontmatter(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"));
      if (parsed.error) {
        errors.push(`"${id}" (${dir}): фронтматтер не парсится (${parsed.error.split("\n")[0]})`);
        continue;
      }
      const fm = parsed.fm;
      if (fm?.name && fm.name !== id) {
        const message = `"${id}" (${dir}): name во фронтматтере = "${fm.name}"`;
        if (name === "vendor") warnings.push(message);
        else errors.push(message);
      }
    }
  }
  const skills = new Map();
  for (const [id, list] of found) {
    if (list.length > 1) {
      errors.push(`скилл "${id}" объявлен в нескольких источниках: ${list.map((l) => `${l.source} (${l.dir})`).join(", ")}`);
    }
    skills.set(id, list[0]);
  }
  return { skills, errors, warnings };
}

const AGENT_BLOCK_KEYS = {
  opencode: new Set(["mode", "permissions", "model"]),
  claude: new Set(["tools", "model"]),
  codex: new Set(["model", "model_reasoning_effort", "model_reasoning_summary", "model_verbosity", "features"]),
};

export function scanAgents(cfg) {
  const found = new Map();
  const errors = [];
  for (const name of cfg.order) {
    const s = cfg.sources[name];
    if (!s || !s.enabled || !s.abs || !s.agents) continue;
    const dir = path.resolve(s.abs, s.agents);
    if (!isDir(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith(".md")) continue;
      const file = path.join(dir, f);
      const parsed = splitFrontmatter(fs.readFileSync(file, "utf8"));
      const id = f.replace(/\.md$/, "");
      if (parsed.error) errors.push(`субагент "${id}": фронтматтер не парсится (${parsed.error.split("\n")[0]})`);
      if (!parsed.fm?.description) errors.push(`субагент "${id}": нет description во фронтматтере`);
      if (parsed.fm?.name && parsed.fm.name !== id) errors.push(`субагент "${id}": name во фронтматтере = "${parsed.fm.name}", имя файла должно совпадать`);
      for (const [agentName, block] of Object.entries(parsed.fm?.agents ?? {})) {
        if (!Object.hasOwn(AGENT_BLOCK_KEYS, agentName)) {
          errors.push(`субагент "${id}": неизвестный агент "${agentName}" в блоке agents`);
          continue;
        }
        if (block == null) continue;
        if (typeof block !== "object" || Array.isArray(block)) {
          errors.push(`субагент "${id}": блок agents.${agentName} должен быть объектом`);
          continue;
        }
        for (const key of Object.keys(block)) {
          if (!AGENT_BLOCK_KEYS[agentName].has(key)) {
            errors.push(`субагент "${id}": ключ "${key}" не переносится в формат ${agentName} — убери его или добавь поддержку`);
          }
        }
      }
      if (!found.has(id)) found.set(id, []);
      found.get(id).push({ id, file, source: name, fm: parsed.fm, body: parsed.body });
    }
  }
  const agents = new Map();
  for (const [id, list] of found) {
    if (list.length > 1) errors.push(`субагент "${id}" объявлен в нескольких источниках: ${list.map((l) => `${l.source} (${l.file})`).join(", ")}`);
    agents.set(id, list[0]);
  }
  return { agents, errors };
}

export function scanInstructions(cfg) {
  const list = [];
  const errors = [];
  for (const name of cfg.order) {
    const s = cfg.sources[name];
    if (!s || !s.enabled || !s.abs || !s.instructions) continue;
    const dir = path.resolve(s.abs, s.instructions);
    if (!isDir(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith(".md")) continue;
      list.push({ source: name, file: path.join(dir, f), name: f });
    }
  }
  const byName = new Map();
  for (const item of list) {
    if (!byName.has(item.name)) byName.set(item.name, []);
    byName.get(item.name).push(`${item.source} (${item.file})`);
  }
  for (const [name, srcs] of byName) {
    if (srcs.length > 1) errors.push(`фрагмент инструкций "${name}" есть в нескольких источниках: ${srcs.join(", ")}`);
  }
  return { list, errors };
}

const INSTRUCTION_HEADER = "<!-- Сгенерировано agent-toolkit. Правь instructions/ в репозитории, а не этот файл. -->";

export function renderInstructions(files) {
  const parts = files.map((f) => fs.readFileSync(f.file, "utf8").trimEnd());
  return [INSTRUCTION_HEADER, ...parts].join("\n\n") + "\n";
}

const tomlString = (s) => JSON.stringify(String(s ?? ""));

export function renderAgentOpencode(agent) {
  const block = agent.fm.agents?.opencode ?? {};
  const fm = { description: agent.fm.description, mode: block.mode ?? "subagent", ...block };
  fm.mode = block.mode ?? "subagent";
  return `---\n${YAML.stringify(fm).trimEnd()}\n---\n\n${agent.body.trim()}\n`;
}

export function renderAgentClaude(agent) {
  const fm = { name: agent.id, description: agent.fm.description, ...(agent.fm.agents?.claude ?? {}) };
  return `---\n${YAML.stringify(fm).trimEnd()}\n---\n\n${agent.body.trim()}\n`;
}

export function renderAgentCodex(agent) {
  const c = agent.fm.agents?.codex ?? {};
  const lines = [
    "# Сгенерировано agent-toolkit. Правь agents/ в репозитории, а не этот файл.",
    `name = ${tomlString(agent.id)}`,
    `description = ${tomlString(agent.fm.description)}`,
  ];
  for (const key of ["model", "model_reasoning_effort", "model_reasoning_summary", "model_verbosity"]) {
    if (c[key]) lines.push(`${key} = ${tomlString(c[key])}`);
  }
  if (c.features && typeof c.features === "object") {
    for (const [k, v] of Object.entries(c.features)) lines.push(`features.${k} = ${v === true ? "true" : v === false ? "false" : tomlString(v)}`);
  }
  lines.push(`developer_instructions = """\n${agent.body.trim()}\n"""`);
  return lines.join("\n") + "\n";
}

function renderAgentFor(agentName, agent) {
  if (agentName === "claude") return renderAgentClaude(agent);
  if (agentName === "codex") return renderAgentCodex(agent);
  return renderAgentOpencode(agent);
}

export function scanMcp(cfg) {
  const servers = new Map();
  const errors = [];
  for (const name of cfg.order) {
    const s = cfg.sources[name];
    if (!s || !s.enabled || !s.abs || !s.mcp) continue;
    const dir = path.resolve(s.abs, s.mcp);
    if (!isDir(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith(".json")) continue;
      const id = f.replace(/\.json$/, "");
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      } catch (e) {
        errors.push(`MCP "${id}": не парсится (${e.message.split("\n")[0]})`);
        continue;
      }
      if (servers.has(id)) {
        errors.push(`MCP-сервер "${id}" объявлен в нескольких источниках: ${servers.get(id).source} (${servers.get(id).file}), ${name} (${path.join(dir, f)})`);
        continue;
      }
      servers.set(id, { id, source: name, file: path.join(dir, f), config: parsed });
    }
  }
  return { servers, errors };
}

function resolveMountDirectory(abs) {
  for (let directory = abs; ; directory = path.dirname(directory)) {
    try {
      const physical = fs.realpathSync.native(directory);
      return path.join(physical, path.relative(directory, abs));
    } catch (error) {
      if (error.code !== "ENOENT" || directory === path.dirname(directory)) throw error;
    }
  }
}

function buildSkillMounts(cfg, skills, errors) {
  const scopes = new Map();
  const configured = cfg.skillTargets;
  if (configured !== undefined) {
    if (!configured || typeof configured !== "object" || Array.isArray(configured)) {
      errors.push("skillTargets должен быть картой имён скиллов и списков агентов");
    } else {
      for (const [id, agents] of Object.entries(configured)) {
        if (!skills.has(id)) errors.push(`skillTargets: скилл "${id}" не объявлен`);
        if (!Array.isArray(agents) || agents.length === 0) {
          errors.push(`skillTargets: для скилла "${id}" нужен непустой список агентов`);
          continue;
        }
        for (const agent of agents) {
          if (typeof agent !== "string" || !Object.hasOwn(cfg.targets, agent)) {
            errors.push(`skillTargets: неизвестный агент "${String(agent)}" для скилла "${id}"`);
          }
        }
        scopes.set(id, new Set(agents));
      }
    }
  }

  const paths = new Set();
  const byMount = new Map();
  for (const mount of cfg.mounts) {
    if (configured !== undefined) {
      try {
        const physical = resolveMountDirectory(mount.abs);
        const mountKey = process.platform === "win32" ? physical.toLowerCase() : physical;
        if (paths.has(mountKey)) errors.push(`skillTargets: повторяется путь монтирования "${mount.abs}"`);
        paths.add(mountKey);
      } catch (error) {
        errors.push(`skillTargets: не удалось разрешить путь монтирования "${mount.abs}" (${error.code})`);
      }
    }
    const agents = Array.isArray(mount.agents) ? mount.agents : [];
    byMount.set(mount.abs, new Map([...skills].filter(([id]) => {
      const scope = scopes.get(id);
      return !scope || (agents.length > 0 && agents.every((agent) => scope.has(agent)));
    })));
  }

  for (const id of scopes.keys()) {
    if (skills.has(id) && ![...byMount.values()].some((mounted) => mounted.has(id))) {
      errors.push(`skillTargets: для скилла "${id}" нет подходящей точки монтирования`);
    }
  }
  return byMount;
}

export function buildDesiredSkills(cfg) {
  const skills = scanSkills(cfg);
  const errors = [...cfg.errors, ...skills.errors];
  const skillsByMount = buildSkillMounts(cfg, skills.skills, errors);
  return { skills: skills.skills, skillsByMount, errors, warnings: skills.warnings };
}

export function buildDesired(cfg) {
  const skills = buildDesiredSkills(cfg);
  const agents = scanAgents(cfg);
  const instructions = scanInstructions(cfg);
  const mcp = scanMcp(cfg);
  const errors = [...skills.errors, ...agents.errors, ...instructions.errors, ...mcp.errors];
  const warnings = [...skills.warnings];

  const chosen = [];
  if (cfg.mcpSelection) {
    for (const id of cfg.mcpSelection) {
      const entry = mcp.servers.get(id);
      if (!entry) errors.push(`MCP "${id}" выбран в agent-toolkit.local.yaml, но не объявлен ни в одном источнике`);
      else chosen.push(entry);
    }
  } else {
    chosen.push(...mcp.servers.values());
  }

  const rendered = [];

  for (const [agentName, target] of Object.entries(cfg.targets)) {
    const supported = [...agents.agents.values()].filter((a) => a.fm.agents?.[agentName]);
    if (target.agents) {
      for (const a of supported) {
        const content = renderAgentFor(agentName, a);
        const ext = agentName === "codex" ? "toml" : "md";
        const file = path.join(target.agents, `${a.id}.${ext}`);
        rendered.push({
          abs: file,
          kind: "agent",
          agent: agentName,
          agentId: a.id,
          source: a.source,
          content,
        });
      }
    }
    if (target.instructions && instructions.list.length > 0) {
      rendered.push({
        abs: target.instructions,
        kind: "instructions",
        agent: agentName,
        source: "instructions",
        content: renderInstructions(instructions.list),
      });
    }

  }

  return { skills: skills.skills, skillsByMount: skills.skillsByMount, agents: agents.agents, instructions: instructions.list, rendered, errors, warnings, chosen };
}

// ${CLAUDE_PLUGIN_ROOT} существует только при установке плагином, иначе раскрывается в пустоту.
const PLUGIN_ROOT_MARK = "${CLAUDE_PLUGIN_ROOT}";

function markdownFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...markdownFiles(abs));
    else if (entry.isFile() && /\.md$/i.test(entry.name)) found.push(abs);
  }
  return found;
}

const relPath = (root, abs) => path.relative(root, abs).split(path.sep).join("/");

/** Приводит плагинные пути скилла к его собственному каталогу. Возвращает изменённые файлы. */
export function normalizeVendoredSkillPaths(sourceDir) {
  const rewritten = [];
  for (const file of markdownFiles(sourceDir)) {
    const skillId = path.relative(sourceDir, file).split(path.sep)[0];
    const own = `${PLUGIN_ROOT_MARK}/.claude/skills/${skillId}/`;
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes(own)) continue;
    fs.writeFileSync(file, text.split(own).join(""), "utf8");
    rewritten.push(relPath(sourceDir, file));
  }
  return rewritten;
}

/** Markdown-файлы, где после нормализации остался ${CLAUDE_PLUGIN_ROOT}. */
export function findPluginRootPaths(sourceDir) {
  return markdownFiles(sourceDir)
    .filter((file) => fs.readFileSync(file, "utf8").includes(PLUGIN_ROOT_MARK))
    .map((file) => relPath(sourceDir, file));
}
