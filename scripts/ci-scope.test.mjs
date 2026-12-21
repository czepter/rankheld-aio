// node --test scripts/ci-scope.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { classify } from "./ci-scope.mjs";

const sources = (entries = {}) => new Map(Object.entries(entries));
const scope = (changed, entries) => classify(changed, sources(entries));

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
});
