const allowed = new Set(["type", "command", "args", "environment", "env", "cwd", "url", "headers", "enabled", "disabled", "oauth"]);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function transformMcp(agent, id, input, lookupEnv = (key) => process.env[key]) {
  const fail = (message) => { throw new Error(`${agent} MCP "${id}": ${message}`); };
  if (!["opencode", "codex", "claude"].includes(agent)) fail("неизвестный агент");
  if (!object(input)) fail("фрагмент должен быть объектом");
  for (const key of Object.keys(input)) if (!allowed.has(key)) fail(`неподдерживаемый ключ "${key}"`);
  for (const key of ["enabled", "disabled"]) if (input[key] !== undefined && typeof input[key] !== "boolean") fail(`${key} должен быть boolean`);
  if (input.enabled !== undefined && input.disabled !== undefined && input.enabled === input.disabled) fail("противоречивые enabled и disabled");
  const disabled = input.disabled === true || input.enabled === false;
  if (disabled && agent === "claude") fail("отключённые серверы не поддерживаются");
  const expand = (v) => {
    if (typeof v === "string") return agent === "opencode" || lookupEnv === null ? v : v.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key) => {
      const value = lookupEnv(key);
      if (typeof value !== "string" || !value) fail(`переменная окружения "${key}" не задана или пуста`);
      return value;
    });
    if (Array.isArray(v)) return v.map(expand);
    if (object(v)) return Object.fromEntries(Object.entries(v).map(([k, value]) => [k, expand(value)]));
    return v;
  };
  const source = { ...input };
  delete source.oauth;
  const f = expand(source);
  const local = ["local", "stdio"].includes(f.type) || (f.type === undefined && f.command !== undefined);
  const remote = ["remote", "http", "streamableHttp", "sse"].includes(f.type) || (f.type === undefined && f.url !== undefined);
  if (!local && !remote) fail("неизвестный type");
  const map = (v, field) => { if (!object(v) || Object.values(v).some((item) => typeof item !== "string")) fail(`${field} должен быть объектом строк`); return v; };
  let config;
  if (local) {
    if (f.url !== undefined || f.headers !== undefined) fail("локальный сервер содержит url или headers");
    let command, args;
    if (Array.isArray(f.command)) {
      if (!f.command.length || f.command.some((x) => typeof x !== "string" || !x.trim()) || f.args !== undefined) fail("некорректный command или args");
      [command, ...args] = f.command;
    } else {
      command = f.command;
      args = f.args ?? [];
      if (typeof command !== "string" || !command.trim() || !Array.isArray(args) || args.some((x) => typeof x !== "string")) fail("некорректный command или args");
    }
    if (f.env !== undefined && f.environment !== undefined) fail("env и environment заданы одновременно");
    let environment = f.environment ?? f.env;
    if (environment !== undefined) map(environment, "environment");
    if (environment && Object.keys(environment).length === 0) environment = undefined;
    if (f.cwd !== undefined && (typeof f.cwd !== "string" || !f.cwd.trim())) fail("некорректный cwd");
    if (f.cwd !== undefined && agent === "claude") fail("cwd не поддерживается");
    const opts = { ...(args.length ? { args } : {}), ...(environment === undefined ? {} : { env: environment }), ...(f.cwd === undefined ? {} : { cwd: f.cwd }) };
    if (agent === "opencode") config = { type: "local", command: [command, ...args], ...(environment === undefined ? {} : { environment }), ...(f.cwd === undefined ? {} : { cwd: f.cwd }) };
    else config = { ...(agent === "claude" ? { type: "stdio" } : {}), command, ...opts };
  } else {
    if (["command", "args", "env", "environment", "cwd"].some((key) => f[key] !== undefined)) fail("удалённый сервер содержит параметры локального запуска");
    if (typeof f.url !== "string") fail("url должен быть строкой");
    let checkedUrl = f.url;
    if (agent === "opencode") {
      checkedUrl = checkedUrl.replace(/^\{env:[A-Za-z_][A-Za-z0-9_]*\}(?=:\/\/)/, "https");
      checkedUrl = checkedUrl.replace(/^\{env:[A-Za-z_][A-Za-z0-9_]*\}(?=[\/?#]|$)/, "https://example.invalid");
      checkedUrl = checkedUrl.replace(/\{env:[A-Za-z_][A-Za-z0-9_]*\}/g, "1");
    }
    try { new URL(checkedUrl); } catch { fail("url не является валидным URL"); }
    if (f.headers !== undefined) map(f.headers, "headers");
    if (f.type === "sse" && ["opencode", "codex"].includes(agent)) fail("SSE не поддерживается");
    const headers = f.headers === undefined ? {} : { headers: f.headers };
    if (agent === "opencode") config = { type: "remote", url: f.url, ...headers, ...(input.oauth === undefined ? {} : { oauth: input.oauth }) };
    else if (agent === "codex") config = { url: f.url, ...(f.headers === undefined ? {} : { http_headers: f.headers }) };
    else config = { type: f.type === "sse" ? "sse" : "http", url: f.url, ...headers };
  }
  if (disabled) config[agent === "codex" ? "enabled" : "disabled"] = agent === "codex" ? false : true;
  return config;
}
