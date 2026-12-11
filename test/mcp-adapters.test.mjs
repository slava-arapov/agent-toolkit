import test from "node:test";
import assert from "node:assert/strict";
import { transformMcp } from "../lib/mcp-adapters.mjs";

test("адаптеры передают локальному серверу команду и раскрытые переменные", () => {
  const source = { type: "local", command: ["npx", "-y", "server"], environment: { TOKEN: "{env:TEST_TOKEN}" } };
  const env = { TEST_TOKEN: "secret" };
  const lookup = (key) => env[key];
  assert.deepEqual(transformMcp("codex", "demo", source, lookup), { command: "npx", args: ["-y", "server"], env: { TOKEN: "secret" } });
  assert.deepEqual(transformMcp("claude", "demo", source, lookup), { type: "stdio", command: "npx", args: ["-y", "server"], env: { TOKEN: "secret" } });
  assert.equal(transformMcp("opencode", "demo", source, lookup).environment.TOKEN, "{env:TEST_TOKEN}");
});

test("адаптеры не преобразуют SSE в другой транспорт", () => {
  const source = { type: "sse", url: "https://example.invalid/sse" };
  assert.throws(() => transformMcp("codex", "demo", source), /SSE не поддерживается/);
  assert.equal(transformMcp("claude", "demo", source).type, "sse");
});

test("пустое окружение и отсутствие окружения равнозначны", () => {
  assert.deepEqual(transformMcp("codex", "demo", { type: "local", command: ["echo"], environment: {} }), transformMcp("codex", "demo", { type: "local", command: ["echo"] }));
});

test("Codex проверяет URL после раскрытия окружения", () => {
  const source = { type: "remote", url: "{env:TOOLKIT_TEST_MCP_URL}" };
  assert.throws(() => transformMcp("codex", "remote", source, () => undefined), /не задана или пуста/);
  assert.throws(() => transformMcp("codex", "remote", source, () => ""), /не задана или пуста/);
  assert.throws(() => transformMcp("codex", "remote", source, () => "not a url"), /не является валидным URL/);
});

test("OpenCode сохраняет переменную в URL и рабочий каталог", () => {
  assert.equal(transformMcp("opencode", "remote", { type: "remote", url: "https://{env:MCP_HOST}/mcp" }).url, "https://{env:MCP_HOST}/mcp");
  assert.equal(transformMcp("opencode", "port", { type: "remote", url: "https://example.invalid:{env:PORT}/mcp" }).url, "https://example.invalid:{env:PORT}/mcp");
  assert.equal(transformMcp("opencode", "url", { type: "remote", url: "{env:MCP_URL}" }).url, "{env:MCP_URL}");
  assert.equal(transformMcp("opencode", "url-query", { type: "remote", url: "{env:MCP_URL}?query=1" }).url, "{env:MCP_URL}?query=1");
  assert.equal(transformMcp("opencode", "local", { type: "local", command: ["echo"], cwd: "." }).cwd, ".");
});
