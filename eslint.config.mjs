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
    files: ["server/api/**/*.ts", "server/utils/mcp/**/*.ts"],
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
