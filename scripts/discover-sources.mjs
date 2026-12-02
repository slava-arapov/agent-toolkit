import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const HOME = process.env.HOME ?? process.env.USERPROFILE ?? os.homedir();
const LOCAL = path.join(HOME, ".agents", "skills");
const LOCK = path.join(HOME, ".agents", ".skill-lock.json");
const CLONES = process.argv[2];
const OUT = process.argv[3] ?? path.join(process.cwd(), ".state", "provenance.md");

const isDir = (p) => fs.existsSync(p) && fs.statSync(p).isDirectory();
const dirs = (p) =>
  isDir(p) ? fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");

// Установщик пересохраняет файлы (добавляет фронтматтер, меняет переводы строк).
function bodyHash(file) {
  let text = fs.readFileSync(file);
  if (text.includes(0)) return sha1(text);
  text = text
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
  if (/^---\n/.test(text)) text = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  return sha1(text.replace(/[ \t]+$/gm, ""));
}

function fileMap(dir) {
  const map = new Map();
  const walk = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      const p = path.join(d, e.name);
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, rel);
      else if (e.isFile()) map.set(rel, bodyHash(p));
    }
  };
  if (isDir(dir)) walk(dir, "");
  return map;
}

function compare(localDir, upstreamDir) {
  const a = fileMap(localDir);
  const b = fileMap(upstreamDir);
  let same = 0;
  const differ = [];
  const localOnly = [];
  for (const [rel, h] of a) {
    if (!b.has(rel)) localOnly.push(rel);
    else if (b.get(rel) === h) same += 1;
    else differ.push(rel);
  }
  const upstreamOnly = [...b.keys()].filter((r) => !a.has(r));
  return { total: a.size, same, differ, localOnly, upstreamOnly };
}

function frontmatterName(dir) {
  const f = path.join(dir, "SKILL.md");
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const n = m?.[1].match(/^name:\s*(.+)$/m);
  return n ? n[1].replace(/^["']|["']$/g, "").trim() : null;
}

const lock = (() => {
  try {
    return JSON.parse(fs.readFileSync(LOCK, "utf8")).skills ?? {};
  } catch {
    return {};
  }
})();

const targets = dirs(LOCAL).filter((n) => !n.startsWith(".") && n !== "synced" && !lock[n]);

const index = new Map();
for (const repo of dirs(CLONES)) {
  const root = path.join(CLONES, repo);
  const stack = [root];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      const p = path.join(d, e.name);
      if (!e.isDirectory()) continue;
      if (fs.existsSync(path.join(p, "SKILL.md"))) {
        for (const key of new Set([e.name, frontmatterName(p)].filter(Boolean))) {
          if (!index.has(key)) index.set(key, []);
          index.get(key).push({ repo, dir: p, rel: path.relative(root, p).split(path.sep).join("/") });
        }
        continue;
      }
      stack.push(p);
    }
  }
}

const rows = [];
for (const id of targets) {
  const localDir = path.join(LOCAL, id);
  let best = null;
  for (const c of index.get(id) ?? []) {
    const cmp = compare(localDir, c.dir);
    const score = cmp.same / cmp.total;
    if (!best || score > best.score) best = { ...c, cmp, score };
  }
  if (!best) {
    rows.push({ id, verdict: "источник не найден", where: "—", detail: "" });
    continue;
  }
  const { cmp } = best;
  const verdict = cmp.differ.length === 0 && cmp.localOnly.length === 0 ? "совпадает" : "отличается";
  const extra = [];
  if (cmp.differ.length) extra.push(`изменено: ${cmp.differ.join(", ")}`);
  if (cmp.localOnly.length) extra.push(`только локально: ${cmp.localOnly.join(", ")}`);
  if (cmp.upstreamOnly.length) extra.push(`только в апстриме: ${cmp.upstreamOnly.length} файлов`);
  rows.push({
    id,
    verdict,
    where: `${best.repo}:${best.rel}`,
    detail: `${cmp.same}/${cmp.total} файлов совпадает${extra.length ? "; " + extra.join("; ") : ""}`,
  });
}

const counts = rows.reduce((a, r) => ((a[r.verdict] = (a[r.verdict] ?? 0) + 1), a), {});
const lines = ["# Источники неопознанных скиллов", "", `Дата: ${new Date().toISOString().slice(0, 10)}`, "", "## Сводка", ""];
for (const [k, v] of Object.entries(counts)) lines.push(`- ${k}: ${v}`);
lines.push("", "Сравнение по телу файлов: фронтматтер и переводы строк игнорируются.", "", "| скилл | вердикт | кандидат | детали |", "|---|---|---|---|");
for (const r of rows) lines.push(`| ${r.id} | ${r.verdict} | ${r.where} | ${r.detail} |`);
lines.push("");
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join("\n"), "utf8");
console.log(`written: ${OUT}`);
for (const r of rows) console.log(`${r.id}\t${r.verdict}\t${r.where}\t${r.detail}`);
