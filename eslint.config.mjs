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
