import test from "node:test";
import assert from "node:assert/strict";
import { readCodexToml, updateCodexToml } from "../lib/mcp-toml.mjs";

test("точечная замена TOML сохраняет посторонние таблицы и комментарии", () => {
  const original = '# preserve\nmodel = "example"\n\n[mcp_servers.old]\ncommand = "old"\n[mcp_servers.old.env]\nTOKEN = "old"\n\n# manual server\n[mcp_servers.manual]\nurl = "https://example.invalid"\n';
  const updated = updateCodexToml(original, { old: { url: "https://example.invalid/new" } });
  assert.match(updated, /^# preserve\nmodel = "example"/);
  assert.match(updated, /# manual server\n\[mcp_servers.manual\]/);
  assert.equal(readCodexToml(updated).mcp_servers.manual.url, "https://example.invalid");
  assert.equal(readCodexToml(updated).mcp_servers.old.url, "https://example.invalid/new");
  assert.equal(readCodexToml(updated).mcp_servers.old.env, undefined);
});

test("неоднозначная inline-таблица не перезаписывается", () => {
  assert.throws(() => updateCodexToml('mcp_servers = { demo = { url = "https://example.invalid" } }\n', { demo: null }), /безопасно/);
});
