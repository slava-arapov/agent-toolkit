import { parse, stringify } from "smol-toml";

function equal(a, b) {
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== "object") return Object.is(a, b);
  if (a instanceof Date || b instanceof Date) return String(a) === String(b);
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]));
  const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
  return ak.length === bk.length && ak.every((key, i) => key === bk[i] && equal(a[key], b[key]));
}

export function readCodexToml(content) {
  const data = parse(content, { integersAsBigInt: true, unsafeKeyBehaviour: "throw" });
  if (data.mcp_servers !== undefined && (data.mcp_servers === null || typeof data.mcp_servers !== "object" || Array.isArray(data.mcp_servers))) throw new Error("Codex MCP: mcp_servers должен быть таблицей");
  return data;
}

export function updateCodexToml(content, changes) {
  const before = readCodexToml(content);
  const lines = content.match(/.*(?:\r\n|\n|$)/g)?.filter(Boolean) ?? [];
  const kept = [];
  let drop = false;
  let trailing = [];
  for (const line of lines) {
    const match = line.match(/^\s*\[([^\[\]]+)\]\s*(?:#.*)?(?:\r?\n)?$/);
    if (match) {
      if (drop) kept.push(...trailing);
      trailing = [];
      let keys;
      try { keys = Object.keys(readCodexToml(`${line}x = 1\n`).mcp_servers ?? {}); } catch { keys = []; }
      drop = keys.length === 1 && Object.hasOwn(changes, keys[0]);
    }
    if (!drop) kept.push(line);
    else if (/^\s*(?:#.*)?(?:\r?\n)?$/.test(line)) trailing.push(line);
    else trailing = [];
  }
  if (drop) kept.push(...trailing);
  let output = kept.join("");
  const expected = readCodexToml(content);
  for (const [id, value] of Object.entries(changes)) {
    if (!expected.mcp_servers) expected.mcp_servers = {};
    if (value === null) delete expected.mcp_servers[id];
    else expected.mcp_servers[id] = value;
    if (value !== null) output += `${output && !output.endsWith("\n") ? "\n" : ""}\n${stringify({ mcp_servers: { [id]: value } })}`;
  }
  if (expected.mcp_servers && !Object.keys(expected.mcp_servers).length && before.mcp_servers === undefined) delete expected.mcp_servers;
  let actual;
  try { actual = readCodexToml(output); } catch { throw new Error("Codex MCP: невозможно безопасно изменить конфигурацию TOML"); }
  if (!equal(expected, actual)) throw new Error("Codex MCP: нельзя безопасно изменить эту форму TOML; перенеси серверы в отдельные таблицы");
  return output;
}
