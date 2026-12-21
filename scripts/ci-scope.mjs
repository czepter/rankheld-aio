#!/usr/bin/env node
// Decides how much of the test workflow a change needs, from the files it
// touches. Used by the `dedupe` job of .github/workflows/test.yml.
//
//   docs      only prose and pictures          -> no test job runs
//   frontend  only app/ files no server reaches -> lint, typecheck, unit
//   full      anything else                     -> everything, integration too
//
// The integration shards are the expensive part (four jobs with their own
// Postgres), and they only run server/**/*.itest.ts. A file under app/ can
// change their outcome only if one of them, or the server code they load,
// imports it. So the script follows the imports of every file in server/ and
// shared/ (unit tests aside) through to app/, and every app/ file it reaches
// counts as server code. A doc that code reads by its path counts as code too.
//
// Anything this script cannot judge (no base commit, a diff that fails, a
// file outside app/ and the docs) is `full`.
//
// Usage:
//   node scripts/ci-scope.mjs <base-sha> <head-sha>
// Prints `scope=<docs|frontend|full>`, and appends the same line to
// $GITHUB_OUTPUT when that is set.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";

const DOCS = [
  /\.md$/,
  /\.(png|jpe?g|gif|webp)$/,
  /^LICENSE$/,
  /^screenshots\//,
  /^Web-Prototype\//,
];

const FRONTEND = [/^app\//, /^i18n\//, /^public\//];

/** Dependencies change what every test runs against, and are audited. */
const DEPS = [/(^|\/)package\.json$/, /(^|\/)pnpm-lock\.yaml$/];

const RANK = { docs: 0, frontend: 1, full: 2 };

/** The aliases of vitest.config.ts and nuxt, as path prefixes. */
const ALIASES = [
  ["#server/", "server/"],
  ["#shared/", "shared/"],
  ["~~/", ""],
  ["@@/", ""],
  ["~/", "app/"],
  ["@/", "app/"],
];

const EXTENSIONS = [
  "",
  ".ts",
  ".mts",
  ".js",
  ".mjs",
  ".vue",
  ".json",
  "/index.ts",
  "/index.mts",
  "/index.js",
  "/index.mjs",
];

const isCode = (path) => /\.(ts|mts|mjs|js|vue)$/.test(path);
const isUnitTest = (path) =>
  !path.endsWith(".itest.ts") &&
  (/\.test\.ts$/.test(path) || path.includes("/__tests__/"));
/** Where the walk starts: what an integration run loads or may load. */
const isRoot = (path) => /^(server|shared)\//.test(path) && !isUnitTest(path);

/** `import`, `export … from` and `import()`, also of types and across lines. */
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bexport\s*\*\s*from\s*)["']([^"']+)["']/g;

/** The repository path a specifier names, extension aside; null for a
 *  package. */
function target(from, specifier) {
  specifier = specifier.replace(/\?.*$/, ""); // `?raw` and the like
  let base = null;
  if (specifier.startsWith(".")) {
    base = posix.join(posix.dirname(from), specifier);
  } else {
    for (const [prefix, target] of ALIASES)
      if (specifier.startsWith(prefix)) {
        base = target + specifier.slice(prefix.length);
        break;
      }
  }
  return base;
}

/**
 * Every file an integration run can load, following imports from the roots.
 * `reached` holds the files found; `wanted` every path an import names that
 * exists in none of its forms. A change that deletes or renames an app file
 * that server code imports lands in `wanted`, because the import is still
 * there and now points at nothing.
 */
export function reachedByIntegration(sources) {
  const reached = new Set();
  const wanted = new Set();
  const queue = [...sources.keys()].filter(isRoot);
  while (queue.length > 0) {
    const file = queue.pop();
    if (reached.has(file)) continue;
    reached.add(file);
    for (const match of sources.get(file).matchAll(SPECIFIER)) {
      const base = target(file, match[1]);
      if (base === null) continue;
      const found = EXTENSIONS.map((ext) => base + ext).find((path) =>
        sources.has(path),
      );
      if (found) {
        if (!reached.has(found)) queue.push(found);
      } else {
        for (const ext of EXTENSIONS) wanted.add(base + ext);
      }
    }
  }
  return { reached, wanted };
}

/**
 * @param {string[]} changed   paths the change touches
 * @param {Map<string,string>} sources   tracked code file -> its text
 */
export function classify(changed, sources) {
  const { reached, wanted } = reachedByIntegration(sources);

  /** The least a file needs before looking at who reads it by path. A file
   *  under app/ or public/ is never a doc, a picture there is an asset. */
  const base = (file) => {
    if (DEPS.some((re) => re.test(file))) return "full";
    if (FRONTEND.some((re) => re.test(file)))
      return reached.has(file) || wanted.has(file) ? "full" : "frontend";
    if (DOCS.some((re) => re.test(file))) return "docs";
    return "full";
  };

  /** A test that names a doc by its path in a string reads it. Only files
   *  a test job loads count, so a comment or this script's own tests do not.
   *  An app/ file needs no such check: unit tests run for every app/ change,
   *  and no server code reads one by path. */
  const readers = (file) => {
    const named = new RegExp(
      String.raw`["'](?:\.{0,2}/)*` +
        file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        `["']`,
    );
    let need = "docs";
    for (const [path, text] of sources) {
      if (!/^(server|shared|app|i18n)\//.test(path)) continue;
      if (!text.includes(file) || !named.test(text)) continue;
      if (reached.has(path) || path.endsWith(".itest.ts")) return "full";
      need = "frontend";
    }
    return need;
  };

  let scope = "docs";
  for (const file of changed) {
    let need = base(file);
    if (need === "docs") {
      const read = readers(file);
      if (RANK[read] > RANK[need]) need = read;
    }
    if (RANK[need] > RANK[scope]) scope = need;
    if (scope === "full") break;
  }

  return changed.length === 0 ? "full" : scope;
}

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function changedFiles(baseSha, headSha) {
  if (!baseSha || /^0+$/.test(baseSha)) return null;
  try {
    return git("diff", "--name-only", "--no-renames", baseSha, headSha)
      .split("\n")
      .filter(Boolean);
  } catch {
    return null;
  }
}

function trackedSources() {
  const sources = new Map();
  for (const path of git("ls-files").split("\n")) {
    if (!isCode(path) || path.includes("node_modules/")) continue;
    try {
      sources.set(path, readFileSync(path, "utf8"));
    } catch {
      // a tracked file deleted in the working tree
    }
  }
  return sources;
}

function main() {
  const [baseSha, headSha = "HEAD"] = process.argv.slice(2);
  const changed = changedFiles(baseSha, headSha);
  const scope = changed ? classify(changed, trackedSources()) : "full";

  console.error(
    changed
      ? `${changed.length} changed file(s): ${scope}`
      : "no usable base commit: running everything",
  );

  const line = `scope=${scope}\n`;
  process.stdout.write(line);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
