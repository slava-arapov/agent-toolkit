import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const canonical = (value) => {
  if (typeof value === "bigint") return { $integer: value.toString() };
  if (value instanceof Date) return { $date: value.toISOString(), $tomlType: value.constructor.name };
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
};

export function mcpFingerprint(key, value) {
  return crypto.createHmac("sha256", key).update(JSON.stringify(canonical(value))).digest("hex");
}

export function readMcpKey(repoDir, ownership) {
  const file = path.join(repoDir, ".state", "mcp-key");
  if (!fs.existsSync(file)) {
    if (Object.keys(ownership ?? {}).some((identity) => !identity.startsWith("cline:"))) throw new Error("MCP: отсутствует ключ состояния; восстанови .state из резервной копии");
    return null;
  }
  const key = fs.readFileSync(file);
  if (key.length !== 32) throw new Error("MCP: повреждён ключ состояния");
  return key;
}

export function createMcpKey(repoDir) {
  const dir = path.join(repoDir, ".state");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "mcp-key");
  try { fs.writeFileSync(file, crypto.randomBytes(32), { flag: "wx", mode: 0o600 }); }
  catch (e) { if (e.code !== "EEXIST") throw e; }
  return readMcpKey(repoDir, {});
}

const journalPath = (repoDir) => path.join(repoDir, ".state", "mcp-journal.json");
const manifestFile = (repoDir) => path.join(repoDir, ".state", "applied.json");

function atomicWrite(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, contents, { encoding: "utf8", mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } finally { try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== "ENOENT") throw e; } }
}

function contents(file) {
  try { return fs.readFileSync(file, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

export function withMcpLock(repoDir, fn) {
  const dir = path.join(repoDir, ".state");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "mcp.lock");
  let fd;
  try { fd = fs.openSync(file, "wx", 0o600); }
  catch (e) { if (e.code === "EEXIST") throw new Error(`MCP: обнаружена блокировка ${file}; проверь запущенные процессы и удали её вручную, если она устарела`); throw e; }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, started: new Date().toISOString(), id: crypto.randomBytes(16).toString("hex") }));
    return fn();
  } finally { fs.closeSync(fd); fs.unlinkSync(file); }
}

function readPendingMcpJournal(repoDir) {
  const text = contents(journalPath(repoDir));
  if (text === null) return null;
  let journal;
  try { journal = JSON.parse(text); } catch { throw new Error("MCP: повреждён журнал; необходимо ручное восстановление"); }
  if (!journal || journal.version !== 1 || typeof journal.path !== "string" || typeof journal.identity !== "string" || !journal.nextManifest || !journal.beforeManifest || !journal.beforeFile || !journal.afterFile) throw new Error("MCP: некорректный журнал; необходимо ручное восстановление");
  if (journal.identity.startsWith("cline:")) throw new Error("Cline MCP: восстанови незавершённую транзакцию командой apply прежней версии Toolkit");
  return journal;
}

export function assertNoPendingMcpJournal(repoDir) {
  if (readPendingMcpJournal(repoDir)) throw new Error("MCP: обнаружен незавершённый журнал; запусти apply для восстановления");
}

export function recoverMcp(repoDir) {
  const journal = readPendingMcpJournal(repoDir);
  if (!journal) return;
  const file = journalPath(repoDir);
  if (journal.backup !== null && (typeof journal.backup !== "string" || !fs.existsSync(journal.backup))) throw new Error(`MCP: резервная копия недоступна (${journal.backup ?? "не указана"}); необходимо ручное восстановление`);
  const key = readMcpKey(repoDir, { pending: true });
  const fileHash = mcpFingerprint(key, contents(journal.path));
  const manifestHash = mcpFingerprint(key, contents(manifestFile(repoDir)));
  if (fileHash === journal.beforeFile && manifestHash === journal.beforeManifest && journal.beforeFile !== journal.afterFile) {
    fs.unlinkSync(file);
    return;
  }
  if (fileHash === journal.afterFile && manifestHash === journal.afterManifest) { fs.unlinkSync(file); return; }
  if (fileHash === journal.afterFile && manifestHash === journal.beforeManifest) {
    if (mcpFingerprint(key, contents(journal.path)) !== journal.afterFile || mcpFingerprint(key, contents(manifestFile(repoDir))) !== journal.beforeManifest) throw new Error("MCP: состояние изменилось при восстановлении");
    if (mcpFingerprint(key, journal.nextManifest) !== journal.afterManifest) throw new Error("MCP: журнал повреждён");
    atomicWrite(manifestFile(repoDir), journal.nextManifest);
    fs.unlinkSync(file);
    return;
  }
  throw new Error("MCP: состояние изменилось после прерывания; восстанови конфигурацию и манифест вручную");
}

export function writeMcpTransaction(repoDir, entry, previousManifest, nextManifest, backup) {
  const key = readMcpKey(repoDir, nextManifest.mcpOwnership);
  const mf = manifestFile(repoDir);
  const beforeManifest = contents(mf);
  const expectedManifest = previousManifest === null ? null : JSON.stringify(previousManifest, null, 2);
  if (beforeManifest !== expectedManifest) throw new Error("MCP: манифест изменился после plan");
  const expected = entry.existed ? entry.before : null;
  if (contents(entry.path) !== expected) throw new Error(`${entry.agent} MCP: конфигурация изменилась после plan`);
  const nextText = JSON.stringify(nextManifest, null, 2);
  const newFile = entry.content === entry.before && !entry.existed ? null : entry.content;
  const journal = { version: 1, path: entry.path, identity: entry.identity, backup,
    beforeFile: mcpFingerprint(key, expected), afterFile: mcpFingerprint(key, newFile),
    beforeManifest: mcpFingerprint(key, beforeManifest), afterManifest: mcpFingerprint(key, nextText), nextManifest: nextText };
  atomicWrite(journalPath(repoDir), JSON.stringify(journal));
  if (contents(entry.path) !== expected || contents(mf) !== beforeManifest) throw new Error("MCP: конфигурация или манифест изменились после plan; требуется восстановление");
  if (newFile !== expected) atomicWrite(entry.path, newFile);
  atomicWrite(mf, nextText);
  fs.unlinkSync(journalPath(repoDir));
}
