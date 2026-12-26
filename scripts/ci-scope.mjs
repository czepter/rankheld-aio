#!/usr/bin/env node
// Decides how much of the test workflow a change needs, from the files it
// touches. Used by the `dedupe` job of .github/workflows/test.yml.
//
// `scope` (which jobs run):
//   docs      only prose and pictures          -> no test job runs
//   frontend  only app/ files no server reaches -> lint, typecheck, unit
//   full      anything else                     -> everything, integration too
//
// `typecheck_scope` (how the `typecheck` job runs):
//   skip      only prose and pictures          -> typecheck job is skipped
//   server    only non-route server/ internals that no app/ or i18n/ file
//             imports (directly or transitively) -> `pnpm typecheck:server`
//   full      anything else (app/, i18n/, public/, shared/, server/api/,
//             server/routes/, server/ files imported by app/ or i18n/,
//             configs, dependencies)           -> `pnpm typecheck`
//
// The integration shards are the expensive part (four jobs with their own
// Postgres), and they only run server/**/*.itest.ts. A file under app/ can
// change their outcome only if one of them, or the server code they load,
// imports it. So the script follows the imports of every file in server/ and
// shared/ (unit tests aside) through to app/, and every app/ file it reaches
// counts as server code. A doc that code reads by its path counts as code too.
//
// Symmetrically, `typecheck_scope` walks imports from app/ and i18n/ through
// to server/ so any server/ file whose types app/ imports still runs full
// `vue-tsc`. Changes to server/api/ or server/routes/ also run full
// `vue-tsc` because Nitro infers `$fetch`/`useFetch` route types from them.
//
// Anything this script cannot judge (no base commit, a diff that fails, a
// file outside app/ and the docs) is `full`.
//
// Usage:
//   node scripts/ci-scope.mjs <base-sha> <head-sha>
// Prints `scope=<docs|frontend|full>` and
// `typecheck_scope=<skip|server|full>`, and appends the same lines to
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

/** Nitro derives typed `$fetch`/`useFetch` routes from these directories. */
const SERVER_ROUTES = [/^server\/api\//, /^server\/routes\//];

/** Dependencies change what every test runs against, and are audited. */
const DEPS = [/(^|\/)package\.json$/, /(^|\/)pnpm-lock\.yaml$/];

const RANK = { docs: 0, frontend: 1, full: 2 };
const TYPECHECK_RANK = { skip: 0, server: 1, full: 2 };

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
/** Where the integration walk starts: what an integration run loads or may load. */
const isRoot = (path) => /^(server|shared)\//.test(path) && !isUnitTest(path);
/** Where the app typecheck walk starts: every code file `nuxi typecheck` loads. */
const isAppRoot = (path) => /^(app|i18n)\//.test(path);

/** `import`, `export … from` and `import()`, also of types and across lines. */
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bexport\s*\*\s*from\s*)["']([^"']+)["']/g;

function docPathPattern(file) {
  return new RegExp(
    String.raw`["'](?:\.{0,2}/)*` +
      file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
      `["']`,
  );
}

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

function walkImports(sources, roots) {
  const reached = new Set();
  const wanted = new Set();
  const queue = [...roots];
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
 * Every file an integration run can load, following imports from the roots.
 * `reached` holds the files found; `wanted` every path an import names that
 * exists in none of its forms. A change that deletes or renames an app file
 * that server code imports lands in `wanted`, because the import is still
 * there and now points at nothing.
 */
export function reachedByIntegration(sources) {
  return walkImports(sources, [...sources.keys()].filter(isRoot));
}

/**
 * Every file `app/` or `i18n/` imports (directly or transitively), including
 * type-only imports from `server/`. Used so changes to any `server/` module
 * whose types `app/` reads still run full `vue-tsc`.
 */
export function reachedByApp(sources) {
  return walkImports(sources, [...sources.keys()].filter(isAppRoot));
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
    const named = docPathPattern(file);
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

/**
 * Decides whether the `typecheck` job can run fast server-only `tsc`
 * (`server`), must run full `nuxi typecheck` (`full`), or sits out (`skip`).
 *
 * @param {string[]} changed   paths the change touches
 * @param {Map<string,string>} sources   tracked code file -> its text
 * @returns {"skip" | "server" | "full"}
 */
export function classifyTypecheckScope(changed, sources) {
  if (changed.length === 0) return "full";

  const { reached: appReached, wanted: appWanted } = reachedByApp(sources);

  const base = (file) => {
    if (DEPS.some((re) => re.test(file))) return "full";
    if (FRONTEND.some((re) => re.test(file))) return "full";
    if (DOCS.some((re) => re.test(file))) return "skip";
    if (SERVER_ROUTES.some((re) => re.test(file))) return "full";
    if (file.startsWith("server/"))
      return appReached.has(file) || appWanted.has(file) ? "full" : "server";
    return "full";
  };

  const docReaders = (file) => {
    const named = docPathPattern(file);
    let need = "skip";
    for (const [path, text] of sources) {
      if (!/^(server|shared|app|i18n)\//.test(path)) continue;
      if (!text.includes(file) || !named.test(text)) continue;
      if (/^(app|i18n|shared)\//.test(path)) return "full";
      need = "server";
    }
    return need;
  };

  let typecheckScope = "skip";
  for (const file of changed) {
    let need = base(file);
    if (need === "skip") {
      const read = docReaders(file);
      if (TYPECHECK_RANK[read] > TYPECHECK_RANK[need]) need = read;
    }
    if (TYPECHECK_RANK[need] > TYPECHECK_RANK[typecheckScope])
      typecheckScope = need;
    if (typecheckScope === "full") break;
  }

  return typecheckScope;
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
  const sources = changed ? trackedSources() : null;
  const scope = changed ? classify(changed, sources) : "full";
  const typecheckScope = changed
    ? classifyTypecheckScope(changed, sources)
    : "full";

  console.error(
    changed
      ? `${changed.length} changed file(s): scope=${scope} typecheck_scope=${typecheckScope}`
      : "no usable base commit: running everything",
  );

  const lines = `scope=${scope}\ntypecheck_scope=${typecheckScope}\n`;
  process.stdout.write(lines);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, lines);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
