// node --test scripts/ci-scope.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, classifyTypecheckScope } from "./ci-scope.mjs";

const sources = (entries = {}) => new Map(Object.entries(entries));
const scope = (changed, entries) => classify(changed, sources(entries));
const typecheckScope = (changed, entries) =>
  classifyTypecheckScope(changed, sources(entries));

test("prose and pictures run nothing", () => {
  assert.equal(scope(["README.md", "docs/a.md", "screenshots/x.png"]), "docs");
});

test("app files no server code imports skip the integration shards", () => {
  const files = {
    "app/components/rh/RhKpi.vue": "",
    "app/utils/serp-section.ts": "",
    "app/pages/login.vue": "",
  };
  assert.equal(scope([...Object.keys(files), "README.md"], files), "frontend");
});

test("server, shared, config and dependencies run everything", () => {
  for (const file of [
    "server/db/index.ts",
    "shared/utils/x.ts",
    ".github/workflows/test.yml",
    "vitest.config.ts",
    "package.json",
    "app/package.json",
  ])
    assert.equal(scope([file]), "full", file);
});

test("an app file that server code or an itest imports counts as server", () => {
  const files = {
    "server/x.ts": 'import { a } from "~/utils/a";',
    "server/api/__tests__/y.itest.ts":
      'import { b } from "../../../app/test/b";',
    "app/utils/a.ts": 'export { c } from "./c";',
    "app/utils/c.ts": "",
    "app/test/b.ts": "",
    "server/emails/send.ts": 'import de from "~~/i18n/locales/de";',
    "i18n/locales/de.ts": "",
  };
  assert.equal(scope(["i18n/locales/de.ts"], files), "full", "a locale");
  assert.equal(scope(["app/utils/a.ts"], files), "full");
  assert.equal(scope(["app/utils/c.ts"], files), "full", "transitively");
  assert.equal(scope(["app/test/b.ts"], files), "full", "from an itest");
});

test("an import from a unit test changes nothing: unit tests run anyway", () => {
  const files = {
    "server/__tests__/x.test.ts": 'import { a } from "~/composables/useA";',
    "app/composables/useA.ts": "",
  };
  assert.equal(scope(["app/composables/useA.ts"], files), "frontend");
});

test("a doc that a test reads by path runs that test", () => {
  assert.equal(
    scope(["docs/setup.md"], {
      "server/__tests__/doc.test.ts": 'readFileSync("docs/setup.md")',
    }),
    "frontend",
  );
  assert.equal(
    scope(["docs/setup.md"], {
      "server/__tests__/doc.itest.ts": 'readFileSync("../../docs/setup.md")',
    }),
    "full",
  );
});

test("deleting or renaming an app file that server code imports runs everything", () => {
  const files = {
    "server/x.ts": 'import { a } from "~/utils/a";',
    "server/y.ts": 'import { b } from "../app/utils/b.ts";',
  };
  // Both are gone from the tree the walk sees: deleted, or renamed away.
  assert.equal(scope(["app/utils/a.ts"], files), "full");
  assert.equal(scope(["app/utils/b.ts"], files), "full");
  assert.equal(scope(["app/utils/unrelated.ts"], files), "frontend");
});

test("a picture under app/ or public/ is an asset, not a doc", () => {
  assert.equal(scope(["public/logo.png"]), "frontend");
  assert.equal(scope(["app/assets/x.png"]), "frontend");
  assert.equal(scope(["docs/diagram.png"]), "docs");
});

test("a doc named in a comment or outside the tested folders stays a doc", () => {
  assert.equal(
    scope(["README.md", "docs/ga.md"], {
      "server/ga.ts": "/** see `docs/ga.md` */",
      "scripts/ci-scope.test.mjs": 'scope(["README.md"])',
    }),
    "docs",
  );
});

test("an empty diff runs everything", () => {
  assert.equal(scope([]), "full");
  assert.equal(typecheckScope([]), "full");
});

test("typecheck_scope skips docs-only changes", () => {
  assert.equal(
    typecheckScope(["README.md", "docs/a.md", "screenshots/x.png"]),
    "skip",
  );
});

test("typecheck_scope runs full for frontend, shared, API routes, and config", () => {
  for (const file of [
    "app/components/rh/RhKpi.vue",
    "app/utils/serp-section.ts",
    "i18n/locales/de.ts",
    "public/logo.png",
    "shared/utils/x.ts",
    "shared/types/events.ts",
    "server/api/projects/index.get.ts",
    "server/routes/.well-known/oauth-authorization-server.get.ts",
    "nuxt.config.ts",
    "tsconfig.json",
    "tsconfig.server.json",
    "package.json",
    "pnpm-lock.yaml",
    "server/package.json",
    ".github/workflows/test.yml",
  ]) {
    assert.equal(typecheckScope([file]), "full", file);
  }
});

test("typecheck_scope uses server for non-route server internals not imported by app", () => {
  for (const file of [
    "server/workers/processors/gsc-backfill.ts",
    "server/repositories/project.repo.ts",
    "server/db/index.ts",
    "server/db/migrations/0042_example.sql",
    "server/infra/redis.ts",
    "server/emails/templates/welcome.ts",
    "server/plugins/00-validate-env.ts",
    "server/services/gsc/incremental-sync.ts",
    "server/utils/metrics.ts",
  ]) {
    assert.equal(typecheckScope([file]), "server", file);
    assert.equal(scope([file]), "full", `${file} keeps integration shards`);
  }

  assert.equal(
    typecheckScope(["server/workers/index.ts", "README.md"]),
    "server",
    "docs mixed with server internals stays server",
  );
});

test("typecheck_scope upgrades to full when app or i18n imports a server module", () => {
  const files = {
    "app/components/Card.vue":
      '<script setup lang="ts">\nimport type { Board } from "~~/server/services/serp/board";\n</script>',
    "server/services/serp/board.ts":
      'import { loadRows } from "#server/repositories/board.repo";\nexport type Board = ReturnType<typeof loadRows>;',
    "server/repositories/board.repo.ts": "export const loadRows = () => [];",
    "server/workers/processors/unrelated.ts": "",
  };
  assert.equal(
    typecheckScope(["server/services/serp/board.ts"], files),
    "full",
    "directly imported by app",
  );
  assert.equal(
    typecheckScope(["server/repositories/board.repo.ts"], files),
    "full",
    "transitively imported by app",
  );
  assert.equal(
    typecheckScope(["server/workers/processors/unrelated.ts"], files),
    "server",
    "unrelated server file stays server",
  );
});

test("typecheck_scope upgrades to full if a server module imported by app is deleted", () => {
  const files = {
    "app/utils/analytics-types.ts":
      'import type { Status } from "~~/server/services/analytics/connect";',
  };
  assert.equal(
    typecheckScope(["server/services/analytics/connect.ts"], files),
    "full",
  );
  assert.equal(
    typecheckScope(["server/services/analytics/unrelated.ts"], files),
    "server",
  );
});

test("typecheck_scope upgrades to full when server internals are mixed with API or frontend", () => {
  assert.equal(
    typecheckScope([
      "server/workers/processors/gsc-backfill.ts",
      "server/api/health.get.ts",
    ]),
    "full",
  );
  assert.equal(
    typecheckScope([
      "server/repositories/project.repo.ts",
      "app/pages/index.vue",
    ]),
    "full",
  );
  assert.equal(
    typecheckScope([
      "server/repositories/project.repo.ts",
      "shared/types/gsc.ts",
    ]),
    "full",
  );
});

test("typecheck_scope handles docs read by tests consistently with scope", () => {
  assert.equal(
    typecheckScope(["docs/setup.md"], {
      "server/__tests__/doc.test.ts": 'readFileSync("docs/setup.md")',
    }),
    "server",
  );
  assert.equal(
    typecheckScope(["docs/setup.md"], {
      "app/__tests__/doc.test.ts": 'readFileSync("docs/setup.md")',
    }),
    "full",
  );
});
