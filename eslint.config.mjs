import withNuxt from "./.nuxt/eslint.config.mjs";

// Vertical service domain tiers (ADR-017). Every top-level directory and `.ts`
// module under `server/services/` (excluding `__tests__`) belongs to exactly
// one tier — enforced by `server/services/__tests__/service-tier-coverage.test.ts`.
// Dependencies may point down or sideways within a tier, never upward:
//   Tier 2 (composites) -> Tier 1 (sources) -> Tier 0 (foundation)
const SERVICE_TIERS = {
  foundation: [
    "context.ts",
    "errors.ts",
    "token.ts",
    "isolated-steps.ts",
    "cache",
    "events",
    "observability",
    "health",
    "settings",
    "auth",
    "users",
    "account",
    "teams",
    "projects",
    "provider",
    "dataforseo",
    "rendering",
    "spend",
  ],
  sources: [
    "gsc",
    "bing",
    "serp",
    "sitemaps",
    "crawl",
    "cwv",
    "pages",
    "onpage-events",
    "sync-events",
    "analytics",
    "backlinks",
    "domain-metrics",
    "research",
    "ai-visibility",
    "indexnow",
    "groups",
    "annotations",
    "milestones",
  ],
  composites: [
    "performance",
    "search-performance",
    "audit",
    "website-check",
    "page-comparison",
    "measures",
    "recommendations",
    "share",
    "exports",
    "notifications",
    "scheduling",
    "search",
    "mcp",
    "admin",
  ],
};

const SERVICE_TEST_IGNORES = [
  "**/__tests__/**",
  "**/*.test.ts",
  "**/*.itest.ts",
];

const tierFiles = (entries) =>
  entries.map((entry) =>
    entry.endsWith(".ts")
      ? `server/services/${entry}`
      : `server/services/${entry}/**/*.ts`,
  );

// The leading "#" must be escaped in `patterns.group`: no-restricted-imports
// uses gitignore-style globs where an unescaped "#" starts a comment and
// silently never matches (verified against ESLint 10.4.0).
//
// Relative patterns carry a trailing `/**` so same-domain sibling files whose
// basename matches a higher-tier domain (e.g. `provider/calls/serp.ts`,
// `annotations/mcp.ts`) are not false-positived when imported as `./serp` or
// `./mcp`; every Tier 1 and Tier 2 domain is a directory without an index.ts.
const disallowServiceDomains = (domains) =>
  domains.flatMap((domain) => {
    const name = domain.replace(/\.ts$/, "");
    return [
      `\\#server/services/${name}`,
      `\\#server/services/${name}/**`,
      `~~/server/services/${name}`,
      `~~/server/services/${name}/**`,
      `./${name}/**`,
      `../${name}/**`,
      `../../${name}/**`,
    ];
  });

// Shared DB/ORM bans applied to every service tier block (ADR-009). Kept as a
// shared structure because ESLint flat config merges `no-restricted-imports`
// by replacing earlier matching blocks rather than concatenating options, so
// each non-overlapping tier block must carry both the DB ban and its tier ban.
const SERVICE_DB_RESTRICTIONS = {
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
    {
      name: "~~/server/db/schema.postgres",
      message:
        "Services must not import table objects directly. Route persistence through #server/repositories instead.",
    },
    {
      name: "~~/server/db",
      message:
        "Services must not open database connections. Route persistence through #server/repositories instead.",
    },
    {
      // Banning the client and the table objects still leaves the ORM
      // itself reachable, and a service holding `sql` can build query
      // fragments that only the repository layer knows how to type.
      // server/services/annotations/mcp.ts did exactly that until
      // 2026-07-30: it assembled `updatedAt: sql`now()`` into an
      // update patch and needed an `as unknown as Date` cast to get
      // the fragment past `$inferInsert`. The fix moved the stamp into
      // annotation.repo.ts's updateByCuidAndUser; this ban is what
      // stops the next one. Repositories are unaffected — they are not
      // in this block's `files`.
      name: "drizzle-orm",
      message:
        "Services must not build SQL. Move the fragment into the repository that owns the table (#server/repositories).",
    },
  ],
  patterns: [
    {
      group: [
        "\\#server/db/schema/*",
        "\\#server/db/schema/**",
        "~~/server/db/schema/*",
        "~~/server/db/schema/**",
        "../db",
        "../../db",
        "../../../db",
        "../db/schema.postgres",
        "../../db/schema.postgres",
        "../../../db/schema.postgres",
        "../db/schema/*",
        "../../db/schema/*",
        "../../../db/schema/*",
        "../db/schema/**",
        "../../db/schema/**",
        "../../../db/schema/**",
      ],
      message:
        "Services must not reach the database or schema directly. Route persistence through #server/repositories instead.",
    },
  ],
};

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
    // A native <select> opens the operating system's menu, which ignores the
    // theme. Use the Select components from app/components/ui/select, or
    // AppFilterSelect / AppActionSelect for a filter or a command.
    files: ["app/**/*.vue"],
    rules: {
      "vue/no-restricted-html-elements": [
        "error",
        {
          element: "select",
          message:
            "Use Select from app/components/ui/select (or AppFilterSelect / AppActionSelect), not a native <select>.",
        },
      ],
    },
  },
  {
    // Every adapter kind in the codebase, in one block: REST (server/api),
    // MCP and the rest of server/utils, background jobs (server/workers),
    // the two .well-known documents (server/routes) and mail rendering and
    // dispatch (server/emails). An adapter parses input, calls a service and
    // translates errors — none of them may query the database directly.
    //
    // `error`, repository-wide, with no ignore list beyond test files. This is
    // the terminal criterion of the five-sub-project service-layer programme:
    // every file under these roots has been moved onto services and
    // repositories, so the rule no longer needs a per-file allowlist. It had
    // one until 2026-07-28; the flip removed it.
    //
    // Note this block's `paths` and `patterns` are deliberately broader than a
    // naive db ban. `paths` matches EXACT specifier strings, so `#server/db`,
    // `~~/server/db` and a relative `../../db` are three separate holes into
    // the same module — banning a module by name only works if you enumerate
    // every name it can be reached by. That is what the `patterns` entry is
    // for, and why this rule reported 31 violations when 83 existed until the
    // aliases were covered.
    // server/utils/** joined this block on 2026-07-29, when the last of the
    // fifteen modules that held raw Drizzle there was migrated. It had its own
    // block at `warn` while that backlog burned down: 15 -> 8 -> 4 -> 3 -> 0.
    // At zero the separate block was pure ceremony, and a rule that only warns
    // is enforced by whoever happens to read the log.
    //
    // server/routes/** and server/emails/** joined on 2026-07-30. Neither has
    // ever held a database import, so this added no errors — the point is that
    // they were the two server/ roots covered by no block at all, which meant
    // the layering was enforced by which directories happened to exist when
    // the rule was written. A new adapter added there would not have been
    // caught. There is no automatic "everything under server/ except services,
    // repositories and db" glob, so this list has to be maintained by hand:
    // add any new adapter root here.
    // server/plugins/** joined on 2026-07-30 with the first Nitro plugin
    // (00-validate-env.ts). A Nitro plugin is an adapter in every sense that
    // matters here — it is an entry point that runs at startup, so a database
    // import there would be the layering hole with the widest blast radius of
    // all: it executes on every boot, before any request.
    files: [
      "server/api/**/*.ts",
      "server/emails/**/*.ts",
      "server/plugins/**/*.ts",
      "server/routes/**/*.ts",
      "server/utils/**/*.ts",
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
              // and the same three depths for schema.postgres and split
              // schema modules) that reach the identical module. Three levels
              // covers every depth the adapter roots above nest to, including
              // server/routes' .well-known subdirectory and
              // server/emails/templates.
              group: [
                "\\#server/db/schema/*",
                "\\#server/db/schema/**",
                "~~/server/db/schema/*",
                "~~/server/db/schema/**",
                "../db",
                "../../db",
                "../../../db",
                "../db/schema.postgres",
                "../../db/schema.postgres",
                "../../../db/schema.postgres",
                "../db/schema/*",
                "../../db/schema/*",
                "../../../db/schema/*",
                "../db/schema/**",
                "../../db/schema/**",
                "../../../db/schema/**",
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
    // Tier 0 (foundation) services (ADR-017): may not reach the database or
    // ORM directly (ADR-009) and may ONLY import Tier 0 services.
    files: tierFiles(SERVICE_TIERS.foundation),
    ignores: SERVICE_TEST_IGNORES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: SERVICE_DB_RESTRICTIONS.paths,
          patterns: [
            ...SERVICE_DB_RESTRICTIONS.patterns,
            {
              group: disallowServiceDomains([
                ...SERVICE_TIERS.sources,
                ...SERVICE_TIERS.composites,
              ]),
              message:
                "Tier 0 (foundation) services may only import Tier 0 services, never Tier 1 (sources) or Tier 2 (composites). See ADR-017.",
            },
          ],
        },
      ],
    },
  },
  {
    // Tier 1 (sources) services (ADR-017): may not reach the database or ORM
    // directly (ADR-009), may import Tier 0 and Tier 1 services, and MUST NOT
    // import Tier 2 (composites) services.
    files: tierFiles(SERVICE_TIERS.sources),
    ignores: SERVICE_TEST_IGNORES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: SERVICE_DB_RESTRICTIONS.paths,
          patterns: [
            ...SERVICE_DB_RESTRICTIONS.patterns,
            {
              group: disallowServiceDomains(SERVICE_TIERS.composites),
              message:
                "Tier 1 (sources) services must not import Tier 2 (composites) services. Move shared primitives down to Tier 0 or Tier 1. See ADR-017.",
            },
          ],
        },
      ],
    },
  },
  {
    // Tier 2 (composites) services (ADR-017): may import Tier 0, Tier 1, and
    // Tier 2 services, and still may not reach the database or ORM directly
    // (ADR-009).
    files: tierFiles(SERVICE_TIERS.composites),
    ignores: SERVICE_TEST_IGNORES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: SERVICE_DB_RESTRICTIONS.paths,
          patterns: SERVICE_DB_RESTRICTIONS.patterns,
        },
      ],
    },
  },
  {
    // findByCuidUnsafeNoOwnershipCheck (server/repositories/project-unsafe.repo.ts)
    // is the unscoped project lookup that backs the system-context
    // (asSystem(...)) path in access.ts. It must not be reachable from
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
    // list.ts, which only uses the member list queries) when tried.
    // Splitting the unsafe lookup into its own single-export module lets a
    // whole-module ban be both correct and precise.
    //
    // This cannot be folded into the "server/services/**/*.ts" block above,
    // and it cannot use the same rule name either. ESLint flat config merges
    // by rule name: a second block configuring `no-restricted-imports` over
    // overlapping files REPLACES the first block's options rather than adding
    // to them, so this ban would silently drop the db-import restrictions for
    // every service file it matches. The two also need different `ignores`
    // (access.ts is exempt here and not there), which one shared block
    // cannot express. Using the `@typescript-eslint/no-restricted-imports`
    // rule name sidesteps both problems: a distinct name is a distinct rule
    // instance, so the two configurations layer instead of colliding.
    //
    // "paths" only matches the exact `#server/repositories/project-unsafe.repo`
    // subpath-import specifier; "patterns" additionally catches a relative
    // import (e.g. `../../repositories/project-unsafe.repo`) reaching the
    // same module, which "paths" cannot see.
    files: ["server/services/**/*.ts"],
    ignores: [
      "server/services/projects/access.ts",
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
                "findByCuidUnsafeNoOwnershipCheck bypasses ownership checks entirely and exists only to back the system-context path in server/services/projects/access.ts. Use requireProjectAccess / findProjectAccessOrNull instead.",
            },
          ],
          patterns: [
            {
              group: ["**/repositories/project-unsafe.repo"],
              message:
                "findByCuidUnsafeNoOwnershipCheck bypasses ownership checks entirely and exists only to back the system-context path in server/services/projects/access.ts. Use requireProjectAccess / findProjectAccessOrNull instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // RANKH-81: one door, `requireProjectAccess(actor, cuid, capability)`.
    // The three owner-only names were deleted, not aliased; this keeps them
    // from coming back (a copy-paste from old code, an old branch). It checks
    // the identifier, so a call, an import and a mock are all caught, tests
    // included. Own rule name, so it layers with the blocks above instead of
    // replacing them.
    files: ["server/**/*.ts", "shared/**/*.ts", "app/**/*.{ts,vue}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "Identifier[name=/^(requireOwnedProject|findOwnedProjectOrNull|resolveOwnedProject)$/]",
          message:
            "Removed in RANKH-81. Use requireProjectAccess / findProjectAccessOrNull from #server/services/projects/access (requireProjectAccessForEvent: #server/utils/project-access-event) and name the capability (project.read, project.write, project.spend, google.connect, members.manage, project.delete).",
        },
        {
          selector:
            "MemberExpression[object.name='projectRepo'][property.name=/^listByUser(AfterId)?$/]",
          message:
            "Removed in RANKH-81. listForMember / listForMemberAfterId for what a person can open, listOwnedByUser for what belongs to the owner alone (quota, costs).",
        },
      ],
    },
  },
  {
    // server/infra/** is a fifth root, added 2026-07-30, and it sits BELOW
    // every layer in ADR-009 rather than inside the adapter -> service ->
    // repository chain. It holds process-wide resources with no business
    // meaning: the environment schema (env.ts) and the lazy Redis clients
    // (redis.ts). Adapters, services and repositories may all import it.
    //
    // That position is only true if the arrows never point back out. If an
    // infra module imported a service, the bottom of the stack would depend on
    // the top and every layer would be in one cycle — services already import
    // #server/infra/redis, so this is a cycle waiting to be written, not a
    // hypothetical. Repositories and db are banned for the same reason:
    // anything in infra runs during boot and connection setup, well before
    // there is a request, a user or a transaction to reason about.
    //
    // Note db/ is exempt from this and stays a peer at the bottom — it reads
    // process.env.DATABASE_URL directly rather than through env.ts, on purpose
    // (see the comment in server/infra/env.ts and AGENTS.md).
    files: ["server/infra/**/*.ts"],
    ignores: ["**/__tests__/**", "**/*.test.ts", "**/*.itest.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // See the "#" escaping note in the repositories block below.
              group: [
                "\\#server/services/**",
                "\\#server/repositories/**",
                "\\#server/db",
                "\\#server/db/**",
                "../services/**",
                "../repositories/**",
                "../db",
                "../db/**",
              ],
              message:
                "server/infra holds process-wide resources that every other layer depends on. It must not depend on them back.",
            },
          ],
        },
      ],
    },
  },
  {
    // Server code logs through server/infra/logger.ts, not `console`.
    //
    // Enforced rather than documented because the thing being prevented is
    // regression, not ignorance: 196 `console.*` calls were migrated to pino
    // in one pass, and one new `console.log` in a processor is invisible in
    // review and produces a line that carries no correlation id, bypasses
    // redaction and cannot be filtered by level. `error`, because a rule that
    // only warns is enforced by whoever happens to read the log.
    //
    // Two exemptions, both deliberate:
    //  - server/db/migrate.ts and server/test/** are standalone CLI entry
    //    points. Their output IS the user interface — a migration runner that
    //    emits JSON to a terminal is worse, not better.
    //  - Tests, per AGENTS.md's blanket test exemption. A test asserting on
    //    log output should use server/test/log-capture.ts.
    files: ["server/**/*.ts"],
    ignores: [
      "**/__tests__/**",
      "**/*.test.ts",
      "**/*.itest.ts",
      "server/db/migrate.ts",
      "server/test/**/*.ts",
    ],
    rules: {
      "no-console": "error",
    },
  },
  {
    // Server code never calls `fetch` itself: a URL that came from a user goes
    // through `safeFetch` (server/infra/outbound), which checks every hop. The
    // file exempted here calls a fixed first-party endpoint (the DataForSEO transport); its target is
    // configuration, not input.
    files: ["server/**/*.ts"],
    ignores: [
      "server/infra/provider/dataforseo-http.ts",
      "server/test/**/*.ts",
      "**/__tests__/**",
      "**/*.test.ts",
      "**/*.itest.ts",
    ],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message: "Use safeFetch from #server/infra/outbound/safe-fetch.",
        },
        {
          name: "$fetch",
          message: "Use safeFetch from #server/infra/outbound/safe-fetch.",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "globalThis",
          property: "fetch",
          message: "Use safeFetch from #server/infra/outbound/safe-fetch.",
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
