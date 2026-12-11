import fs from "node:fs";
import path from "node:path";

const assignment = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#'"\s][^#'"]*?)?)\s*(?:#.*)?$/;

function readLocalEnv(file) {
  let content;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw new Error(`не удалось прочитать ${file} (${error.code})`);
  }

  const values = new Map();
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = assignment.exec(line);
    if (!match) throw new Error(`${file}:${index + 1}: ожидается NAME=value`);
    const [, key, doubleQuoted, singleQuoted, unquoted] = match;
    if (values.has(key)) throw new Error(`${file}:${index + 1}: повторное объявление переменной`);
    values.set(key, doubleQuoted ?? singleQuoted ?? unquoted ?? "");
  }
  return values;
}

export function mcpEnvForSource(cfg) {
  const files = new Map();
  const valuesAt = (dir) => {
    const file = path.resolve(dir, ".env");
    if (!files.has(file)) {
      try { files.set(file, { values: readLocalEnv(file) }); }
      catch (error) { files.set(file, { error }); }
    }
    const { values, error } = files.get(file);
    if (error) throw error;
    return values;
  };

  return (source) => {
    const root = valuesAt(cfg.repoDir);
    const local = valuesAt(cfg.sources[source].abs);
    return (key) => {
      const value = process.env[key];
      return typeof value === "string" ? value : local.get(key) ?? root.get(key);
    };
  };
}
