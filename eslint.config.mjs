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
    // errors — they must not query the database directly either.
    //
    // `error`, repository-wide, with no ignore list beyond test files. This is
    // the terminal criterion of the five-sub-project service-layer programme:
    // every file under server/api, server/utils/mcp and server/workers has been
    // moved onto services and repositories, so the rule no longer needs a
    // per-file allowlist. It had one until 2026-07-28; the flip removed it.
    //
    // Note this block's `paths` and `patterns` are deliberately broader than a
    // naive db ban. `paths` matches EXACT specifier strings, so `#server/db`,
    // `~~/server/db` and a relative `../../db` are three separate holes into
    // the same module — banning a module by name only works if you enumerate
    // every name it can be reached by. That is what the `patterns` entry is
    // for, and why this rule reported 31 violations when 83 existed until the
    // aliases were covered.
    files: [
      "server/api/**/*.ts",
      "server/utils/mcp/**/*.ts",
      "server/workers/**/*.ts",
    ],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.itest.ts"],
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
    // server/utils/** (excluding the mcp subtree, which the adapter block
    // above already covers at `error`).
    //
    // This is the blind spot the sub-project 5 flip did not close. The adapter
    // rule fires on server/api, server/utils/mcp and server/workers, so a
    // module sitting at server/utils/*.ts could hold raw Drizzle and be
    // imported straight from an adapter without the rule ever seeing it —
    // `import { getProjectSyncStatus } from "#server/utils/project-gsc-sync"`
    // reads exactly like a service import at the call site.
    //
    // Fifteen modules were in that state when this block was written. Four
    // remain (7 warnings between them), and that count is the point of
    // keeping this at `warn`: it is a visible, countable backlog, not an
    // exemption.
    //
    //   15 (32cae72) -> 8 (5c62750) -> 4 (spec 5.1, in progress)
    //
    // Still here: dataforseo-admin.ts, dataforseo-locations-sync.ts,
    // events.ts, worker-task-schedules.ts. events.ts is infrastructure with
    // many callers and is deliberately last.
    //
    // Migrated since: project-gsc-sync.ts, serp-import.ts, page-groups.ts,
    // admin-stats.ts, user-properties.ts, worker-task-audit.ts, and auth.ts
    // (whose irreducible Drizzle handle now comes from
    // server/repositories/auth-adapter.repo.ts, where a database handle
    // belongs, rather than being exempted).
    //
    // When the count reaches zero, merge this block into the adapter block
    // above at `error` and delete it.
    files: ["server/utils/**/*.ts"],
    ignores: [
      "server/utils/mcp/**",
      "**/__tests__/**",
      "**/*.test.ts",
      "**/*.itest.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "warn",
        {
          paths: [
            {
              name: "#server/db",
              message:
                "server/utils is not a data-access layer. Move the query into a repository under #server/repositories and the logic into a service under #server/services.",
            },
            {
              name: "#server/db/schema.postgres",
              message:
                "server/utils must not import table objects. Move the query into a repository under #server/repositories.",
            },
            {
              name: "~~/server/db",
              message:
                "server/utils is not a data-access layer. Move the query into a repository under #server/repositories.",
            },
            {
              name: "~~/server/db/schema.postgres",
              message:
                "server/utils must not import table objects. Move the query into a repository under #server/repositories.",
            },
          ],
          patterns: [
            {
              group: [
                "../db",
                "../../db",
                "../db/schema.postgres",
                "../../db/schema.postgres",
              ],
              message:
                "server/utils is not a data-access layer. Move the query into a repository under #server/repositories.",
            },
          ],
        },
      ],
    },
  },
  {
    // Services must not reach the database directly. `error`, not `warn`.
    //
    // This sat at `warn` with no comment explaining why it had not been
    // escalated alongside the adapter rule above, which went through a
    // deliberate, documented `warn` -> `error` progression. Given that, the
    // `warn` read as an oversight rather than a decision, and the count of
    // violations in server/services is zero -- so `error` costs nothing today
    // and is the only thing that stops the first one from merging. A rule
    // that only warns is enforced by whoever happens to read the log.
    //
    // The sibling server/utils block above stays at `warn` on purpose: it has
    // a real, countable backlog of eight modules (5.1), and flipping it would
    // break the build rather than prevent a regression.
    files: ["server/services/**/*.ts"],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.itest.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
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
