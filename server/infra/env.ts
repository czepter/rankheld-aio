import { z } from "zod";

import { hasUsableTokenEncryptionKey } from "./token-encryption-key";

/**
 * Fail-fast validation of the server-side environment.
 *
 * Why this exists: there was no schema, and every call site defended itself
 * with an inline fallback — `process.env.REDIS_URL || "redis://localhost:6379"`
 * being the worst of them. A production deployment that forgot REDIS_URL did
 * not refuse to boot; it booted happily and pointed at a localhost Redis that
 * was not there, so the failure surfaced later, somewhere else, as a timeout.
 * A missing variable should be a boot error that names the variable.
 *
 * Two rules govern what belongs in the required set:
 *
 * 1. Required means "no deployment of this app can function without it".
 *    Feature-gated integrations (DataForSEO, Google Search Console OAuth,
 *    Browserless, the admin MCP token) are legitimately unset in deployments
 *    that do not use them, and the modules that read them already branch on
 *    absence or throw a specific error when the feature is actually invoked.
 *    Promoting those to required would break working installs to catch a
 *    misconfiguration their own code already reports.
 * 2. Optional entries still get a *format* check when they are present, so a
 *    typo'd GSC_TOKEN_ENC_KEY fails at boot rather than inside aes-256-gcm.
 *
 * Note on DATABASE_URL: this schema validates it, but `server/db/index.ts`
 * deliberately keeps reading `process.env.DATABASE_URL` itself rather than
 * going through here. server/test/setup-integration.ts rewrites that variable
 * in a Vitest setupFile precisely because #server/db opens its pool at import
 * time; routing the read through a memoised parse would add a second, subtler
 * ordering dependency on top of that one. See AGENTS.md.
 */

/**
 * `KEY=` in a .env file yields an empty string, not `undefined` — and
 * `.env.example` is full of those. An empty value is an unset value for every
 * variable here, so normalise before parsing; otherwise `.optional()` never
 * triggers and `.min(1)` reports "too small" instead of "required".
 */
function compactEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const compacted: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string" && value.trim() !== "") {
      compacted[key] = value;
    }
  }
  return compacted;
}

const booleanish = z.enum(["true", "false"]);
const positiveInt = z.coerce.number().int().positive();

export const serverEnvSchema = z
  .object({
    // ---------------------------------------------------------------------
    // Required. Nothing in server/ works without these.
    // ---------------------------------------------------------------------

    /** Postgres/TimescaleDB connection string. server/db/index.ts throws without it. */
    DATABASE_URL: z.url(),
    /** Redis connection string. Backs BullMQ, SSE pub/sub, metrics, caching, rate limiting. */
    REDIS_URL: z.url(),
    /**
     * Public origin of the app. Required rather than defaulted: seven call sites
     * used to fall back to "http://localhost:9999", which in production means
     * OAuth redirect URIs, DataForSEO postback URLs and verification emails all
     * silently point at localhost. That is the exact failure mode this file
     * exists to stop.
     */
    BETTER_AUTH_URL: z.url(),

    /**
     * better-auth signing secret. Optional *in the schema* but required for the
     * "server" entry point — see ENTRY_POINT_REQUIREMENTS below.
     */
    BETTER_AUTH_SECRET: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: Google Search Console integration.
    // A deployment that never connects a GSC property never reads these, and
    // server/utils/gsc-oauth.ts already throws a named error ("OAUTH_STATE_SECRET
    // not configured" / "GSC_TOKEN_ENC_KEY not configured") when they are needed
    // and missing.
    // ---------------------------------------------------------------------
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    OAUTH_STATE_SECRET: z.string().min(1).optional(),
    /**
     * 64 hex chars (or 128 hex chars from Coolify pre-v4.0.0 `SERVICE_HEX_64_*`,
     * using the first 64 chars) — fed to aes-256-gcm via Buffer.from(key, "hex").
     * Validated together with `GSC_TOKEN_ENC_KEY_LEGACY` below so boot fails only
     * when key variables are set and neither yields a usable 32-byte hex key.
     */
    GSC_TOKEN_ENC_KEY: z.string().min(1).optional(),
    /**
     * Optional 64-hex key from existing Coolify installations
     * (`SERVICE_BASE64_GSC_TOKEN`). When valid 64-hex, used as the active key so
     * existing connections stay readable and a rollback to v0.3.1 remains intact;
     * non-hex values (auto-generated on fresh Coolify installs) are ignored when
     * `GSC_TOKEN_ENC_KEY` is usable.
     */
    GSC_TOKEN_ENC_KEY_LEGACY: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: Bing Webmaster Tools integration. OAuth client registered inside
    // Bing Webmaster Tools. Reuses OAUTH_STATE_SECRET and GSC_TOKEN_ENC_KEY.
    // ---------------------------------------------------------------------
    BING_CLIENT_ID: z.string().min(1).optional(),
    BING_CLIENT_SECRET: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: SERP rank tracking (DataForSEO).
    // .env.example ships these blank; server/workers/lib/serp/dataforseo.ts
    // treats blank credentials as "SERP dispatch disabled".
    // ---------------------------------------------------------------------
    DATAFORSEO_LOGIN: z.string().min(1).optional(),
    DATAFORSEO_PASSWORD: z.string().min(1).optional(),
    DATAFORSEO_BASE_URL: z.url().optional(),
    DATAFORSEO_POSTBACK_SECRET: z.string().min(1).optional(),
    DATAFORSEO_SERP_DEPTH: positiveInt.optional(),

    // ---------------------------------------------------------------------
    // Optional: Browserless (rendering detection, CWV).
    // server/workers/lib/browserless.ts has its own default URL and an
    // isBrowserlessConfigured() gate, plus a cloud API-key fallback path.
    // ---------------------------------------------------------------------
    /**
     * Deliberately NOT `z.url()`, though it should be. The developer .env in
     * this repo holds a bare hostname with no scheme ("browserless.czpt.de"),
     * which `new URL(...)` in createBrowserlessRequest() cannot parse — so it is
     * already broken for anything that actually calls Browserless, and a URL
     * check here would turn that into a hard boot failure for an unrelated
     * variable. Fixing the value is a separate change with a separate blast
     * radius; this schema is not the place to force it.
     */
    BROWSERLESS_URL: z.string().min(1).optional(),
    BROWSERLESS_TOKEN: z.string().min(1).optional(),
    BROWSERLESS_API_KEY: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: site audit (server/services/audit/limits.ts has the defaults).
    // ---------------------------------------------------------------------
    AUDIT_MAX_CONCURRENT_RUNS: positiveInt.optional(),
    AUDIT_FULL_RUNS_KEPT: positiveInt.optional(),
    AUDIT_MAX_RENDERED_PAGES: positiveInt.optional(),

    // ---------------------------------------------------------------------
    // Optional: MCP.
    // ADMIN_MCP_TOKEN is an optional static bearer for the admin MCP; unset
    // only switches that header auth off (OAuth for admins still works).
    // MCP_OAUTH_JWT_SECRET falls back to
    // BETTER_AUTH_SECRET; MCP_INSTANCE_ID falls back to the pid.
    // ---------------------------------------------------------------------
    ADMIN_MCP_TOKEN: z.string().min(1).optional(),
    MCP_OAUTH_JWT_SECRET: z.string().min(1).optional(),
    MCP_INSTANCE_ID: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: mail. server/emails/send.ts defaults to a localhost Mailpit.
    // ---------------------------------------------------------------------
    NUXT_SMTP_HOST: z.string().min(1).optional(),
    NUXT_SMTP_PORT: positiveInt.optional(),
    NUXT_SMTP_USER: z.string().min(1).optional(),
    NUXT_SMTP_PASS: z.string().min(1).optional(),
    NUXT_SMTP_SECURE: booleanish.optional(),
    NUXT_MAIL_FROM: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: observability (server/infra/logger.ts, server/infra/sentry.ts).
    // ---------------------------------------------------------------------
    /**
     * pino level. Unset means "decide from NODE_ENV" — info in production, debug
     * in development, warn under test. Named explicitly rather than accepting
     * any string so `LOG_LEVEL=verbose` fails at boot instead of silently
     * disabling logging (pino throws on an unknown level at first use, which is
     * a much later and much stranger failure).
     */
    LOG_LEVEL: z
      .enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"])
      .optional(),
    /**
     * Force pretty-printing on or off. Unset means pretty everywhere except
     * production and test. Exists so a developer debugging the prod log pipeline
     * can turn JSON on locally without faking NODE_ENV.
     */
    LOG_PRETTY: booleanish.optional(),
    /**
     * Error tracking. Sentry-SDK-compatible, so this points at a self-hosted
     * GlitchTip in this project's deployments rather than sentry.io — GlitchTip
     * speaks the same ingest protocol and is AGPL, which is the standing
     * preference here.
     *
     * Unset is a first-class state and the default: server/infra/sentry.ts does
     * not even import @sentry/node without it, so a deployment that runs no
     * collector pays nothing — no network calls, no instrumentation, no warning
     * on every boot. Deliberately NOT `z.url()`: GlitchTip DSNs are URLs, but
     * so is every typo, and the SDK reports a malformed DSN better than a
     * regex here would.
     */
    SENTRY_DSN: z.string().min(1).optional(),
    /** Environment tag on Sentry events. Falls back to NODE_ENV. */
    SENTRY_ENVIRONMENT: z.string().min(1).optional(),
    /** Release tag on Sentry events — a git sha in CI-built images. */
    SENTRY_RELEASE: z.string().min(1).optional(),

    // ---------------------------------------------------------------------
    // Optional: legal. Links shown on the sign-up forms; the app reads them as
    // Nuxt public runtime config, production warns when one is missing.
    // ---------------------------------------------------------------------
    NUXT_PUBLIC_LEGAL_IMPRINT_URL: z.url().optional(),
    NUXT_PUBLIC_LEGAL_PRIVACY_URL: z.url().optional(),

    // ---------------------------------------------------------------------
    // Optional: everything else server/ reads.
    // ---------------------------------------------------------------------
    NODE_ENV: z.enum(["development", "production", "test"]).optional(),
    /** Per-process Postgres pool size. server/test/setup-integration.ts pins it to 1. */
    DB_POOL_MAX: positiveInt.optional(),
    AUTH_REQUIRE_EMAIL_VERIFICATION: booleanish.optional(),
    /** Comma-separated origin list for better-auth. */
    BETTER_AUTH_TRUSTED_ORIGINS: z.string().min(1).optional(),
    /** Coolify-injected app origins, used as additional trusted origins. */
    SERVICE_URL_APP: z.string().min(1).optional(),
    SERVICE_FQDN_APP: z.string().min(1).optional(),
    /** Signing secret for generated OG images. */
    OG_IMAGE_SECRET: z.string().min(1).optional(),
    /**
     * Filesystem base for raw DataForSEO payloads (server/infra/serp-raw-storage.ts).
     * Defaults to ./.data/serp-raw, resolved against the process cwd — /app in the
     * container, where both compose files mount the serp_raw_data volume. Optional
     * because a deployment that never sets it still gets the default; present so a
     * deployment that mounts the volume elsewhere can say so.
     */
    SERP_RAW_BASE: z.string().min(1).optional(),
    /** Test-only. Never read by production code; validated so a typo is visible. */
    TEST_DATABASE_URL: z.url().optional(),
  })
  .superRefine((data, ctx) => {
    const hasAnyKeyInput =
      data.GSC_TOKEN_ENC_KEY !== undefined ||
      data.GSC_TOKEN_ENC_KEY_LEGACY !== undefined;
    if (hasAnyKeyInput && !hasUsableTokenEncryptionKey(data)) {
      ctx.addIssue({
        code: "custom",
        path: ["GSC_TOKEN_ENC_KEY"],
        message:
          "must be 64 or 128 hex characters (or provide a 64-hex GSC_TOKEN_ENC_KEY_LEGACY)",
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/**
 * The two entry points do not need identical environments, and pretending they
 * do would mean handing the worker process a secret it never reads.
 *
 * `BETTER_AUTH_SECRET` signs sessions. Only the Nitro server has sessions —
 * nothing reachable from server/workers/index.ts reads it. The prod, CI and
 * Coolify compose files reflect that: they pass it to the `app` service and
 * not to `worker`. Making it unconditionally required would have broken every
 * one of those worker containers at boot, for a variable they correctly do not
 * have.
 *
 * Everything in the schema's required block above is required for both.
 */
const ENTRY_POINT_REQUIREMENTS = {
  server: ["BETTER_AUTH_SECRET"],
  worker: [],
} as const satisfies Record<string, readonly (keyof ServerEnv)[]>;

export type EnvEntryPoint = keyof typeof ENTRY_POINT_REQUIREMENTS;

export class EnvValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(
      [
        `Invalid server environment (${issues.length} problem${issues.length === 1 ? "" : "s"}):`,
        ...issues.map((issue) => `  - ${issue}`),
        "",
        "See .env.example for the full list of variables.",
      ].join("\n"),
    );
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

/**
 * Pure parse. Reports EVERY problem in one error rather than failing on the
 * first — fixing a misconfigured deployment one restart per variable is the
 * thing that makes fail-fast validation annoying enough to get removed.
 */
export function parseServerEnv(
  source: NodeJS.ProcessEnv,
  entryPoint?: EnvEntryPoint,
): ServerEnv {
  const compacted = compactEnv(source);
  const result = serverEnvSchema.safeParse(compacted);

  const issues = result.success
    ? []
    : result.error.issues.map((issue) => {
        const name = issue.path.join(".") || "(root)";
        // "Invalid input: expected string, received undefined" is zod's way of
        // saying a required variable is absent. Say that instead: the person
        // reading this is looking at a crashed deployment, not a type error.
        // Keep custom superRefine messages intact even when the issue path
        // points to an unset optional variable (e.g. GSC_TOKEN_ENC_KEY unset
        // while GSC_TOKEN_ENC_KEY_LEGACY holds an unusable value).
        const missing =
          issue.code !== "custom" && compacted[name] === undefined;
        return missing ? `${name} is missing` : `${name}: ${issue.message}`;
      });

  if (entryPoint) {
    for (const name of ENTRY_POINT_REQUIREMENTS[entryPoint]) {
      if (compacted[name] === undefined) {
        issues.push(
          `${name} is missing (required by the ${entryPoint} process)`,
        );
      }
    }
  }

  if (!result.success || issues.length > 0) {
    throw new EnvValidationError(issues);
  }

  return result.data;
}

let cached: ServerEnv | null = null;

/**
 * Memoised accessor for reading values. Checks the schema only — no
 * entry-point requirements, because a module calling getRedis() has no idea
 * which process it is running in and must not fail on a variable that its
 * process legitimately lacks. The entry-point check is assertServerEnv()'s
 * job, and it has already run by the time this matters.
 */
export function getEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}

/**
 * Startup hook, called once per process: from the Nitro plugin in
 * server/plugins/00-validate-env.ts and from server/workers/index.ts.
 */
export function assertServerEnv(entryPoint: EnvEntryPoint): void {
  cached = parseServerEnv(process.env, entryPoint);
}

/** Test seam: drop the memoised parse so a test can vary process.env. */
export function __resetEnvCacheForTests(): void {
  cached = null;
}
