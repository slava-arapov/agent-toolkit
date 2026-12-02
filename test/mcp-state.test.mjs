import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMcpKey, mcpFingerprint, recoverMcp, withMcpLock } from "../lib/mcp-state.mjs";

test("отпечаток не зависит от порядка ключей и меняется при изменении записи", () => {
  const key = Buffer.alloc(32, 7);
  assert.equal(mcpFingerprint(key, { b: 2, a: { y: 2, x: 1 } }), mcpFingerprint(key, { a: { x: 1, y: 2 }, b: 2 }));
  assert.notEqual(mcpFingerprint(key, { token: "one" }), mcpFingerprint(key, { token: "two" }));
  assert.notEqual(mcpFingerprint(key, { date: new Date("2020-01-01T00:00:00Z") }), mcpFingerprint(key, { date: new Date("2021-01-01T00:00:00Z") }));
});

test("восстановление завершает запись владения после замены конфига", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-state-"));
  const key = createMcpKey(repo), state = path.join(repo, ".state");
  const config = path.join(repo, "config.json"), manifest = path.join(state, "applied.json");
  const before = JSON.stringify({ items: {} }, null, 2), after = JSON.stringify({ items: {}, mcpOwnership: { demo: {} } }, null, 2);
  fs.writeFileSync(config, "new");
  fs.writeFileSync(manifest, before);
  fs.writeFileSync(path.join(state, "mcp-journal.json"), JSON.stringify({ version: 1, path: config, identity: `opencode:${config}`, backup: null, beforeFile: mcpFingerprint(key, "old"), afterFile: mcpFingerprint(key, "new"), beforeManifest: mcpFingerprint(key, before), afterManifest: mcpFingerprint(key, after), nextManifest: after }));
  withMcpLock(repo, () => recoverMcp(repo));
  assert.equal(fs.readFileSync(manifest, "utf8"), after);
  assert.equal(fs.existsSync(path.join(state, "mcp-journal.json")), false);
});

test("восстановление не перезаписывает изменённый пользователем конфиг", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-state-"));
  const key = createMcpKey(repo), state = path.join(repo, ".state");
  const config = path.join(repo, "config.json"), manifest = path.join(state, "applied.json");
  const before = JSON.stringify({ items: {} }), after = JSON.stringify({ items: {}, mcpOwnership: {} });
  fs.writeFileSync(config, "user edit");
  fs.writeFileSync(manifest, before);
  fs.writeFileSync(path.join(state, "mcp-journal.json"), JSON.stringify({ version: 1, path: config, identity: "demo", backup: null, beforeFile: mcpFingerprint(key, "old"), afterFile: mcpFingerprint(key, "new"), beforeManifest: mcpFingerprint(key, before), afterManifest: mcpFingerprint(key, after), nextManifest: after }));
  assert.throws(() => withMcpLock(repo, () => recoverMcp(repo)), /вручную/);
  assert.equal(fs.readFileSync(config, "utf8"), "user edit");
  assert.equal(fs.readFileSync(manifest, "utf8"), before);
});
