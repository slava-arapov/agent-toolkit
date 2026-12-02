// Resolves the locale file path so the skill carries no project-specific layout.
// The path is NOT hardcoded anywhere: `src/locales/hy.json` is merely the most
// common shape, and other projects put locales elsewhere (`locales/`, `i18n/`,
// `packages/*/src/locales/`, ...).
//
// Resolution order (first hit wins):
//   1. explicit path — CLI argument of the calling script
//   2. $ARMENIAN_LOCALE_FILE (or $ARMENIAN_SOURCE_LOCALE_FILE for the source locale)
//   3. auto-discovery — search the working directory tree for the file by name
//
// Discovery deliberately refuses to guess: zero matches and several matches are
// both errors that tell the caller to pass the path explicitly. A wrong locale
// file would be written silently, and that is exactly the class of failure this
// skill exists to prevent.
//
// CLI usage (prints the resolved path, useful when filling in a subagent prompt):
//   node locale-path.cjs                      -> path of hy.json
//   node locale-path.cjs --basename ru.json   -> path of the source-language locale
//   node locale-path.cjs --root packages/app  -> limit the search to a subtree

const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'dist-ssr', 'build', 'out',
  'coverage', '.next', '.nuxt', '.output', '.cache', '.turbo', 'vendor',
  '.idea', '.vscode', '.venv', 'venv', '__pycache__',
]);

const MAX_DEPTH = 7;

function findByName(basename, root, maxDepth = MAX_DEPTH) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // unreadable directory - not fatal for a search
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name === basename) {
        found.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  };
  walk(root, 0);
  return found;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function resolveLocale(explicit, options = {}) {
  const {
    basename = 'hy.json',
    envVar = 'ARMENIAN_LOCALE_FILE',
    root = process.cwd(),
    label = 'locale file',
  } = options;

  const chosen = explicit || process.env[envVar];
  if (chosen) {
    if (!fs.existsSync(chosen)) {
      fail(`${label}: "${chosen}" does not exist (given ${explicit ? 'as an argument' : `via $${envVar}`}).`);
    }
    return chosen;
  }

  const found = findByName(basename, root);

  if (found.length === 0) {
    fail(
      `${label}: no "${basename}" found under ${root}.\n`
      + `Pass the path explicitly, or set $${envVar}.`,
    );
  }

  if (found.length > 1) {
    fail(
      `${label}: several "${basename}" files found — refusing to guess:\n`
      + found.map((f) => `  ${f}`).join('\n')
      + `\nPass the intended one explicitly, or set $${envVar}.`,
    );
  }

  return found[0];
}

module.exports = { resolveLocale, findByName };

if (require.main === module) {
  const args = process.argv.slice(2);
  const takeOption = (name) => {
    const i = args.indexOf(name);
    if (i === -1) return undefined;
    const value = args[i + 1];
    args.splice(i, 2);
    return value;
  };

  const basename = takeOption('--basename') || 'hy.json';
  const root = takeOption('--root') || process.cwd();
  const envVar = basename === 'hy.json' ? 'ARMENIAN_LOCALE_FILE' : 'ARMENIAN_SOURCE_LOCALE_FILE';

  console.log(resolveLocale(args[0], { basename, root, envVar, label: `locale file (${basename})` }));
}