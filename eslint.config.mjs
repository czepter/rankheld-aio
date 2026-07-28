import withNuxt from "./.nuxt/eslint.config.mjs";

export default withNuxt(
  {
    ignores: [".claude/worktrees/**", "docs/superpowers/workflows/**"],
  },
  {
    rules: {
      "@typescript-eslint/unified-signatures": "off",
      "vue/multi-word-component-names": "off",
      "vue/require-default-prop": "off",
      "vue/html-self-closing": "off",
    },
  },
  {
    // Workers are a third adapter kind alongside REST (server/api) and MCP
    // (server/utils/mcp): they parse a job, call services, and translate
    // errors — they must not query the database directly either. Kept at
    // `warn` (not `error`) because these 15 files are not yet cleaned; the
    // flip to `error` is a later task once they are.
    files: [
      "server/api/**/*.ts",
      "server/utils/mcp/**/*.ts",
      "server/workers/**/*.ts",
    ],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.itest.ts"],
    rules: {
      "no-restricted-imports": [
        "warn",
        {
          paths: [
            {
              name: "#server/db",
              message:
                "Adapters must not query the database directly. Call a service in #server/services instead.",
            },
            {
              name: "#server/db/schema.postgres",
              message:
                "Adapters must not import table objects. Call a service in #server/services instead.",
            },
            {
              name: "#server/repositories",
              message:
                "Adapters must not query repositories directly. Call a service in #server/services instead.",
            },
            {
              name: "~~/server/db",
              message:
                "Adapters must not query the database directly. Call a service in #server/services instead.",
            },
            {
              name: "~~/server/db/schema.postgres",
              message:
                "Adapters must not import table objects. Call a service in #server/services instead.",
            },
          ],
          patterns: [
            {
              // See the "#" escaping note in the repositories block below —
              // an unescaped "#" starts a comment in this glob syntax and
              // the pattern silently never matches.
              group: ["\\#server/repositories/*"],
              message:
                "Adapters must not query repositories directly. Call a service in #server/services instead.",
            },
            {
              // `paths` only matches exact specifier strings, so it cannot
              // see the relative forms (`../db`, `../../db`, `../../../db`,
              // and the same three depths for schema.postgres) that reach
              // the identical module. Cover every depth actually used under
              // server/api, server/utils/mcp and server/workers.
              group: [
                "../db",
                "../../db",
                "../../../db",
                "../db/schema.postgres",
                "../../db/schema.postgres",
                "../../../db/schema.postgres",
              ],
              message:
                "Adapters must not query the database directly. Call a service in #server/services instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // Scoped flip from `warn` to `error` for the adapter files sub-projects
    // 1-3 of the service-layer programme actually cleaned (verified via
    // `npx eslint server/api server/utils/mcp` reporting zero
    // no-restricted-imports warnings for every path below, 2026-07-27) — see
    // docs/superpowers/notes/2026-07-26-layering-violations.md. This list
    // must only ever grow as more directories are cleaned; do not widen it
    // to `server/api/**` or `server/utils/mcp/**` while the 41 files listed
    // in that doc still warn.
    // Square brackets MUST be escaped. ESLint matches `files` with globs, so an
    // unescaped `[cuid]` is a character class — it matches a single character
    // from {c,u,i,d}, never the literal directory named `[cuid]`. Written
    // plainly, 14 of these 15 entries silently matched nothing and only
    // `index.get.ts` was ever enforced. Verified by probe: an unescaped
    // bracketed path reported a warning (the repo-wide rule) instead of the
    // error below.
    files: [
      "server/api/projects/index.get.ts",
      "server/api/projects/\\[cuid\\]/overview.get.ts",
      "server/api/projects/\\[cuid\\]/queries.get.ts",
      "server/api/projects/\\[cuid\\]/queries/\\[query\\].get.ts",
      "server/api/projects/\\[cuid\\]/pages.get.ts",
      "server/api/projects/\\[cuid\\]/pages/\\[slug\\].get.ts",
      "server/api/projects/\\[cuid\\]/performance/daily-details.get.ts",
      "server/api/projects/\\[cuid\\]/annotations.get.ts",
      "server/api/projects/\\[cuid\\]/annotations.post.ts",
      "server/api/projects/\\[cuid\\]/annotations/\\[annotationCuid\\].put.ts",
      "server/api/projects/\\[cuid\\]/annotations/timeline.get.ts",
      "server/api/projects/\\[cuid\\]/queries/\\[query\\]/target-page.patch.ts",
      "server/api/projects/\\[cuid\\]/queries/\\[query\\]/target-page.delete.ts",
      "server/utils/mcp/tools/performance.ts",
      "server/utils/mcp/tools/handlers.ts",
      // Sub-project 4 (SERP), Task 7 — verified zero no-restricted-imports
      // warnings for every path below via `npx eslint server/api
      // server/utils/mcp`. server/api/admin/dataforseo/tracked-keywords/[id].patch.ts
      // is deliberately NOT listed: it stays on a direct db import by design
      // (see its characterization itest and
      // docs/superpowers/notes/2026-07-26-layering-violations.md).
      "server/api/projects/\\[cuid\\]/competitors/\\[id\\].delete.ts",
      "server/api/projects/\\[cuid\\]/competitors/index.get.ts",
      "server/api/projects/\\[cuid\\]/competitors/index.post.ts",
      "server/api/projects/\\[cuid\\]/competitors/suggestions.get.ts",
      "server/api/projects/\\[cuid\\]/competitors/suggestions/\\[domain\\]/decline.post.ts",
      "server/api/projects/\\[cuid\\]/groups/\\[groupId\\].delete.ts",
      "server/api/projects/\\[cuid\\]/groups/\\[groupId\\].get.ts",
      "server/api/projects/\\[cuid\\]/groups/\\[groupId\\].put.ts",
      "server/api/projects/\\[cuid\\]/groups/index.post.ts",
      "server/api/projects/\\[cuid\\]/page-groups/\\[groupId\\].delete.ts",
      "server/api/projects/\\[cuid\\]/page-groups/\\[groupId\\].put.ts",
      "server/api/projects/\\[cuid\\]/page-groups/index.post.ts",
      "server/api/projects/\\[cuid\\]/rankings.get.ts",
      "server/api/projects/\\[cuid\\]/serp-trend.get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keyword-groups/\\[groupId\\].delete.ts",
      "server/api/projects/\\[cuid\\]/tracked-keyword-groups/\\[groupId\\].get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keyword-groups/\\[groupId\\].patch.ts",
      "server/api/projects/\\[cuid\\]/tracked-keyword-groups/index.get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keyword-groups/index.post.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/\\[id\\].get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/\\[id\\].patch.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/\\[id\\]/history.get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/\\[id\\]/snapshot.get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/bulk-frequency.post.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/index.get.ts",
      "server/api/projects/\\[cuid\\]/tracked-keywords/index.post.ts",
      // Sub-project 5, Task (workers rewire) — verified zero
      // no-restricted-imports warnings for every path below via `npx eslint`
      // on each file individually.
      "server/api/dataforseo/languages.get.ts",
      "server/api/dataforseo/locations/\\[code\\].get.ts",
      "server/api/dataforseo/locations/countries.get.ts",
      "server/api/dataforseo/locations/search.get.ts",
      "server/api/admin/users/\\[id\\].get.ts",
      "server/api/admin/users/\\[id\\].patch.ts",
      "server/api/admin/users/\\[id\\].delete.ts",
      "server/api/admin/worker-task-events.get.ts",
      "server/api/admin/dataforseo/keywords/\\[id\\]/tasks.get.ts",
      // Sub-project 5, Task (workers rewire, second batch) — verified zero
      // no-restricted-imports warnings for every path below via `npx eslint`
      // on each file individually.
      "server/api/projects/\\[cuid\\]/cwv.get.ts",
      "server/api/projects/\\[cuid\\]/pages/options.get.ts",
      "server/api/projects/\\[cuid\\]/serp-defaults.get.ts",
      "server/api/projects/\\[cuid\\]/serp-defaults.patch.ts",
      "server/api/projects/\\[cuid\\]/sitemaps.get.ts",
      "server/api/projects/count.get.ts",
      "server/api/projects/index.post.ts",
      "server/api/resend-verification.post.ts",
      // Sub-project 5, Task (workers rewire — GSC OAuth adapters + MCP
      // oauth-store/audit/task-events) — verified zero
      // no-restricted-imports warnings for every path below via `npx eslint`
      // on each file individually.
      "server/api/gsc/oauth-start.get.ts",
      "server/api/gsc/oauth-callback.get.ts",
      "server/api/gsc/connections/\\[id\\]/sites.get.ts",
      "server/api/projects/\\[cuid\\]/gsc-connect.post.ts",
      "server/utils/mcp/oauth-store.ts",
      "server/utils/mcp/audit.ts",
      "server/utils/mcp/admin/audit.ts",
      "server/utils/mcp/admin/tools/task-events.ts",
      // Sub-project 5, Task (workers rewire — final six adapters). This
      // closes the one exception this programme carried for months: the
      // admin tracked-keywords patch endpoint (see its unmodified
      // characterization itest at
      // server/api/admin/dataforseo/tracked-keywords/__tests__/id.patch.characterization.itest.ts)
      // now routes through updateTrackedKeywordActive
      // (server/services/serp/keyword-units.ts) instead of a direct db
      // import — verified zero no-restricted-imports warnings for every
      // path below via `npx eslint` on each file individually.
      "server/api/admin/dataforseo/tracked-keywords.get.ts",
      "server/api/admin/dataforseo/tracked-keywords/\\[id\\].patch.ts",
      "server/api/admin/page-status-checks.post.ts",
      "server/api/account/mcp/consents/\\[id\\].delete.ts",
      "server/api/dev/auto-login.post.ts",
      "server/api/projects/\\[cuid\\]/events.get.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "#server/db",
              message:
                "Adapters must not query the database directly. Call a service in #server/services instead.",
            },
            {
              name: "#server/db/schema.postgres",
              message:
                "Adapters must not import table objects. Call a service in #server/services instead.",
            },
            {
              name: "#server/repositories",
              message:
                "Adapters must not query repositories directly. Call a service in #server/services instead.",
            },
          ],
          patterns: [
            {
              group: ["\\#server/repositories/*"],
              message:
                "Adapters must not query repositories directly. Call a service in #server/services instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["server/services/**/*.ts"],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.itest.ts"],
    rules: {
      "no-restricted-imports": [
        "warn",
        {
          paths: [
            {
              name: "#server/db/schema.postgres",
              message:
                "Services must not import table objects directly. Route persistence through #server/repositories instead.",
            },
            {
              // Banning only the table objects leaves the connection itself
              // reachable: a service could `import { db }` and query directly,
              // which is the exact bypass this layer exists to prevent.
              name: "#server/db",
              message:
                "Services must not open database connections. Route persistence through #server/repositories instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // findByCuidUnsafeNoOwnershipCheck (server/repositories/project-unsafe.repo.ts)
    // is the unscoped project lookup that backs the system-context
    // (asSystem(...)) path in ownership.ts. It must not be reachable from
    // anywhere else, or the "grep for asSystem(" claim in
    // server/services/context.ts stops being true.
    //
    // This bans the whole module rather than just the one named export.
    // Restricting a single named export via `importNames` does not work
    // here: this codebase's services import repositories with
    // `import * as xRepo from "..."`, and ESLint cannot tell which property
    // a namespace import will dereference, so `importNames` treats *any*
    // namespace import of the module as importing every export — which
    // false-positived on unrelated callers of project.repo.ts (e.g.
    // list.ts, which only uses listByUser/listByUserAfterId) when tried.
    // Splitting the unsafe lookup into its own single-export module lets a
    // whole-module ban be both correct and precise.
    //
    // This is a distinct rule instance (not folded into the
    // "server/services/**/*.ts" block below) because that block sets
    // no-restricted-imports to "warn" for unrelated db-import restrictions,
    // and a single no-restricted-imports rule instance can only carry one
    // severity — "error" here would have silently downgraded to "warn" if
    // merged into that block, or (as a later block targeting the same
    // files) have replaced it outright and dropped the db-import warning
    // for every non-ownership service file. That's why this uses the
    // `@typescript-eslint/no-restricted-imports` rule name instead of the
    // core `no-restricted-imports` one — a distinct rule name, so it layers
    // instead of colliding.
    //
    // "paths" only matches the exact `#server/repositories/project-unsafe.repo`
    // subpath-import specifier; "patterns" additionally catches a relative
    // import (e.g. `../../repositories/project-unsafe.repo`) reaching the
    // same module, which "paths" cannot see.
    files: ["server/services/**/*.ts"],
    ignores: [
      "server/services/projects/ownership.ts",
      "**/__tests__/**",
      "**/*.test.ts",
      "**/*.itest.ts",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "#server/repositories/project-unsafe.repo",
              message:
                "findByCuidUnsafeNoOwnershipCheck bypasses ownership checks entirely and exists only to back the system-context path in server/services/projects/ownership.ts. Use requireOwnedProject / findOwnedProjectOrNull instead.",
            },
          ],
          patterns: [
            {
              group: ["**/repositories/project-unsafe.repo"],
              message:
                "findByCuidUnsafeNoOwnershipCheck bypasses ownership checks entirely and exists only to back the system-context path in server/services/projects/ownership.ts. Use requireOwnedProject / findOwnedProjectOrNull instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["server/repositories/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // The leading "#" must be escaped: no-restricted-imports'
              // "patterns" matching uses gitignore-style globs internally,
              // where an unescaped "#" starts a comment and the pattern
              // silently never matches (verified against ESLint 10.4.0).
              group: ["\\#server/services/**"],
              message:
                "Repositories must not depend on services — dependencies point one way.",
            },
          ],
        },
      ],
    },
  },
);
