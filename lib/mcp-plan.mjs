import fs from "node:fs";
import path from "node:path";
import { transformMcp } from "./mcp-adapters.mjs";
import { readCodexToml, updateCodexToml } from "./mcp-toml.mjs";
import { mcpFingerprint, readMcpKey } from "./mcp-state.mjs";
import { mcpEnvForSource } from "./mcp-env.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const controlled = new Set(["type", "command", "args", "environment", "env", "cwd", "url", "headers", "http_headers", "enabled", "disabled", "transport", "transportType"]);
const stable = (v) => JSON.stringify(v, (_, value) => typeof value === "bigint" ? { $integer: value.toString() } : isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);

function projection(agent, id, entry) {
  if (!isObject(entry)) throw new Error(`${agent} MCP "${id}": запись должна быть объектом`);
  let f;
  if (agent === "codex") {
    f = { ...Object.fromEntries(Object.entries(entry).filter(([key]) => controlled.has(key))), headers: entry.http_headers };
    delete f.http_headers;
    f.type = f.url === undefined ? "local" : "remote";
  } else f = Object.fromEntries(Object.entries(entry).filter(([key]) => controlled.has(key) || (agent === "opencode" && key === "oauth")));
  for (const key of Object.keys(f)) if (f[key] === undefined) delete f[key];
  return transformMcp(agent, id, f, null);
}

function mergeEntry(agent, current, desired) {
  if (agent === "codex" && current && (current.url === undefined) !== (desired.url === undefined)) {
    const incompatible = current.url === undefined ? ["env_vars", "environment_id"] : ["env_http_headers", "bearer_token_env_var", "http_headers_helper", "oauth", "oauth_resource", "scopes"];
    if (incompatible.some((key) => current[key] !== undefined)) throw new Error("смена транспорта конфликтует с дополнительными настройками сервера");
  }
  const extras = Object.fromEntries(Object.entries(current ?? {}).filter(([key]) => !controlled.has(key) && !(agent === "opencode" && key === "oauth")));
  return { ...extras, ...desired };
}

export function buildMcpPlan(cfg, chosen, manifest) {
  const ownership = manifest.mcpOwnership === undefined ? {} : manifest.mcpOwnership;
  if (!isObject(ownership)) throw new Error("MCP: повреждено состояние владения");
  for (const [identity, records] of Object.entries(ownership)) {
    if (identity.startsWith("cline:")) continue;
    if (!/^(opencode|codex|claude):/.test(identity) || !isObject(records)) throw new Error("MCP: повреждено состояние владения");
    for (const record of Object.values(records)) if (!isObject(record) || record.version !== 1 || !/^[a-f0-9]{64}$/.test(record.managed) || !/^[a-f0-9]{64}$/.test(record.full)) throw new Error("MCP: повреждена запись владения");
  }
  const key = readMcpKey(cfg.repoDir, ownership);
  const envForSource = mcpEnvForSource(cfg);
  const actions = [], conflicts = [], errors = [], warnings = [];
  for (const agent of ["opencode", "codex", "claude"]) {
    const file = cfg.targets[agent]?.config;
    if (!file) continue;
    const identity = `${agent}:${path.resolve(file)}`;
    const owned = ownership[identity] ?? {};
    if (!isObject(owned)) throw new Error(`MCP: повреждено состояние ${agent}`);
    const existed = fs.existsSync(file);
    const text = existed ? fs.readFileSync(file, "utf8") : "";
    let config, servers;
    try {
      config = agent === "codex" ? readCodexToml(text) : text ? JSON.parse(text) : {};
      if (!isObject(config)) throw new Error("конфиг должен быть объектом");
      if (agent === "opencode") {
        if (config.mcp !== undefined && !isObject(config.mcp)) throw new Error("mcp должен быть объектом");
        servers = config.mcp?.servers === undefined ? {} : config.mcp.servers;
      } else {
        const declared = agent === "codex" ? config.mcp_servers : config.mcpServers;
        servers = declared === undefined ? {} : declared;
      }
      if (!isObject(servers)) throw new Error("список серверов должен быть объектом");
    } catch { errors.push(`${agent} MCP: конфигурация не парсится или имеет неверную структуру`); continue; }
    const originalSnapshot = stable(config);
    const next = { ...servers }, changes = {}, ops = [], validIds = new Set();
    const desiredIds = new Set(chosen.map((entry) => entry.id));
    for (const entry of chosen) {
      const id = entry.id;
      try {
        const want = transformMcp(agent, id, entry.config, agent === "opencode" ? undefined : envForSource(entry.source));
        if (agent !== "opencode" && entry.config.oauth !== undefined) warnings.push(`${agent} MCP "${id}": настройка OAuth OpenCode не переносится`);
        const current = servers[id];
        const record = owned[id];
        if (record && (!isObject(record) || record.version !== 1 || !/^[a-f0-9]{64}$/.test(record.managed) || !/^[a-f0-9]{64}$/.test(record.full))) throw new Error("повреждена запись владения");
        if (current !== undefined) {
          const normalized = projection(agent, id, current);
          if (record ? mcpFingerprint(key, normalized) !== record.managed : stable(normalized) !== stable(want)) {
            conflicts.push({ path: file, reason: `${agent} MCP "${id}": существующая запись отличается` });
            continue;
          }
        }
        const sameProjection = current !== undefined && stable(projection(agent, id, current)) === stable(want);
        const merged = sameProjection ? current : mergeEntry(agent, current, want);
        next[id] = merged;
        validIds.add(id);
        if (current === undefined || stable(current) !== stable(merged)) {
          changes[id] = merged;
          ops.push({ agent, path: file, name: id, kind: current === undefined ? "add" : "update" });
        } else if (!record) ops.push({ agent, path: file, name: id, kind: "adopt" });
      } catch (e) { errors.push(`${agent} MCP "${id}": ${e.message}`); }
    }
    for (const [id, record] of Object.entries(owned)) {
      if (desiredIds.has(id)) continue;
      const current = servers[id];
      if (current !== undefined && (!key || !isObject(record) || mcpFingerprint(key, current) !== record.full)) {
        conflicts.push({ path: file, reason: `${agent} MCP "${id}": запись изменена, удаление запрещено` });
        continue;
      }
      delete next[id];
      if (current !== undefined) changes[id] = null;
      ops.push({ agent, path: file, name: id, kind: "remove" });
    }
    if (agent === "opencode") {
      const settingsPath = path.join(cfg.repoDir, "mcp", "settings.json");
      let settings = {};
      try { if (fs.existsSync(settingsPath)) settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")); }
      catch { errors.push("MCP: mcp/settings.json не парсится"); }
      if (!isObject(settings) || Object.keys(settings).some((k) => k !== "timeout")) { errors.push("MCP: неподдерживаемые настройки OpenCode"); settings = {}; }
      config.mcp = { ...(config.mcp ?? {}), servers: next };
      if (settings.timeout === undefined) delete config.mcp.timeout; else config.mcp.timeout = settings.timeout;
    } else if (agent !== "codex") config.mcpServers = next;
    let content;
    try { content = agent === "codex" ? updateCodexToml(text, changes) : existed && stable(config) === originalSnapshot ? text : JSON.stringify(config, null, 2) + "\n"; }
    catch (e) { errors.push(e.message); continue; }
    const records = {};
    for (const id of validIds) records[id] = { full: next[id], managed: projection(agent, id, next[id]) };
    if (ops.length || content !== text) actions.push({ agent, path: file, identity, existed, before: text, content, records, ops });
  }
  return { actions, conflicts, errors, warnings };
}
