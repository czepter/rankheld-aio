import pino from "pino";
import type { Logger } from "pino";

import { getEnv } from "./env";

/**
 * The process's structured logger.
 *
 * ## Why this exists
 *
 * There were 196 `console.*` calls in server/, 165 of them under
 * server/workers/. Three things followed from that, all of them observed:
 *
 *  - A failed 16-month GSC backfill for one tenant was invisible unless
 *    somebody happened to be tailing the container. `console.error` writes to
 *    stderr and nowhere else.
 *  - Nothing tied a job's lines together. A processor that logged eight
 *    breadcrumbs at four concurrency produced 32 interleaved lines with no
 *    field to group them by, so reading one job's story meant guessing.
 *  - "How often does this fail" was a question you answered by reading logs by
 *    hand, because the lines were prose (`[cwvOnDiscovery] Browserless timeout
 *    - will retry`) rather than data.
 *
 * pino answers all three: one JSON object per line, child loggers that carry
 * bindings (`jobId`, `requestId`) onto every line they emit, and levels that
 * actually filter.
 *
 * ## Why this lives in server/infra and not server/utils
 *
 * `server/utils/**` is an adapter root under ADR-009 — it is in the
 * `no-restricted-imports` adapter block in eslint.config.mjs, which is the
 * right place for anything that parses input and calls a service. A logger is
 * neither: it is process-level plumbing that every layer needs, including
 * repositories and services, and a service importing an adapter would be the
 * layering violation the ADR exists to prevent. `server/infra/**` is
 * deliberately outside every lint block for exactly this class of module (it
 * already holds env.ts and redis.ts, which services and repositories reach for
 * the same way). The rule for what may live here: no database access, no
 * business rules, no h3 — process plumbing only. Nothing in server/infra
 * imports anything else in server/, which is what keeps it safe to import from
 * any layer.
 */

/**
 * Redaction is not optional, and it is not a nice-to-have.
 *
 * This app holds AES-256-GCM-encrypted Google refresh tokens, a
 * BETTER_AUTH_SECRET that signs every session, a GSC_TOKEN_ENC_KEY that
 * decrypts those refresh tokens, and DataForSEO credentials that cost money
 * when used. A logger that prints any of those to stdout is strictly worse
 * than the console calls it replaced, because logs get shipped somewhere and
 * kept.
 *
 * Two mechanisms, because they catch different things:
 *
 *  1. `redact.paths` below, which pino applies to the merged object. Fast
 *     (compiled to property accessors at construction) but it can only see
 *     structured fields at the paths named.
 *  2. `scrubMessage()`, applied to the message string. Necessary because the
 *     single most common thing this codebase logs is `error.message`, and an
 *     ioredis/undici/postgres error message routinely embeds the connection
 *     string it failed to dial — credentials and all.
 *
 * pino throws on duplicate entries in `paths`, so this list is deduplicated by
 * construction: top-level names appear once, and the wildcard forms cover the
 * one-level-deep case that `paths` cannot express otherwise.
 */
const SECRET_FIELD_NAMES = [
  "authorization",
  "cookie",
  "password",
  "secret",
  "token",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "idToken",
  "id_token",
  "invitationToken",
  "apiKey",
  "api_key",
  "clientSecret",
  "client_secret",
  "encryptedRefreshToken",
  "connectionString",
  "dsn",
  // The env var names themselves, because a "config dump" log line is exactly
  // the shape that leaks all of them at once.
  "DATABASE_URL",
  "REDIS_URL",
  "BETTER_AUTH_SECRET",
  "GSC_TOKEN_ENC_KEY",
  "GSC_TOKEN_ENC_KEY_LEGACY",
  "OAUTH_STATE_SECRET",
  "GOOGLE_CLIENT_SECRET",
  "BING_CLIENT_SECRET",
  "DATAFORSEO_PASSWORD",
  "DATAFORSEO_POSTBACK_SECRET",
  "BROWSERLESS_TOKEN",
  "BROWSERLESS_API_KEY",
  "ADMIN_MCP_TOKEN",
  "MCP_OAUTH_JWT_SECRET",
  "OG_IMAGE_SECRET",
  "SENTRY_DSN",
] as const;

/** Header names that carry credentials, at every nesting we actually log. */
const HEADER_PATHS = [
  "headers",
  "req.headers",
  "request.headers",
  "res.headers",
  "response.headers",
].flatMap((prefix) => [
  `${prefix}.authorization`,
  `${prefix}.cookie`,
  `${prefix}["set-cookie"]`,
  `${prefix}["x-api-key"]`,
  `${prefix}["x-goog-api-key"]`,
  `${prefix}["proxy-authorization"]`,
]);

export const redactPaths: string[] = [
  ...SECRET_FIELD_NAMES,
  ...SECRET_FIELD_NAMES.map((name) => `*.${name}`),
  ...HEADER_PATHS,
];

/**
 * Patterns that only ever appear inside strings, so `redact.paths` cannot see
 * them.
 *
 * `CREDENTIAL_URL` is the one that matters in practice: `postgres://user:pw@…`
 * and `redis://:pw@…` show up verbatim in connection-failure messages, and
 * those messages are the ones most likely to be logged at error level and
 * forwarded to a collector.
 */
const CREDENTIAL_URL = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+)(:[^\s/@]*)?@/gi;
const BEARER_TOKEN = /\b(bearer|token)\s+[\w.~+/-]{16,}={0,2}/gi;
/**
 * `?token=…` / `&api_key=…`. Credentials in a query string are not covered by
 * the two patterns above — `user:pw@host` has no `@` here and there is no
 * `bearer ` keyword — and they reach a collector through any field that holds
 * a whole URL: an error message, a breadcrumb, a logged request. That is not
 * hypothetical; a self-hosted Browserless token leaked exactly this way.
 */
const CREDENTIAL_QUERY_PARAM =
  /([?&](?:token|api[-_]?key|access[-_]?token|secret|password|signature|sig)=)[^&\s#"']+/gi;

/**
 * A user's MCP API key (`rh_` + 43 characters), cut-off ones included. No word
 * boundary on purpose: `%20rh_…` and an escaped `\nrh_…` must match too.
 */
const MCP_API_KEY = /rh_[A-Za-z0-9_-]{20,}/g;

/** Safe on any string, including a serialized JSON line. */
export function scrubApiKeys(text: string): string {
  return text.includes("rh_")
    ? text.replace(MCP_API_KEY, "rh_[REDACTED]")
    : text;
}

/** Exported for the redaction test; not part of the logging API. */
export function scrubMessage(raw: string): string {
  const message = scrubApiKeys(raw);
  if (
    !message.includes("://") &&
    !/\b(bearer|token)\s/i.test(message) &&
    !message.includes("=")
  ) {
    return message;
  }
  return message
    .replace(CREDENTIAL_URL, "$1[REDACTED]@")
    .replace(CREDENTIAL_QUERY_PARAM, "$1[REDACTED]")
    .replace(
      BEARER_TOKEN,
      (_match, keyword: string) => `${keyword} [REDACTED]`,
    );
}

type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

/**
 * Levels, and what each one means here. These are the rules the 196 migrated
 * call sites were mapped against, so they are worth stating rather than
 * leaving to taste:
 *
 *  - `error` — the operation failed and somebody may need to act. Always
 *    carries `err`.
 *  - `warn`  — degraded but handled: a retry, a skipped item, a fallback, a
 *    vendor returning something unexpected that we coped with.
 *  - `info`  — one line per meaningful unit of work: a job's outcome, a cron
 *    registration, a batch's totals. Production default; the volume budget is
 *    "a human could read a day of these".
 *  - `debug` — per-item breadcrumbs inside a unit of work (per page, per
 *    query, per API page). These were the majority of the `console.log` calls
 *    and are the reason production logs were unreadable.
 */
function defaultLevel(): LogLevel {
  switch (getEnv().NODE_ENV) {
    // Vitest captures stdout per test file; a logger that writes on import
    // makes every suite noisy for no benefit, and the two tests that assert on
    // log output build their own destination.
    case "test":
      return "warn";
    case "production":
      return "info";
    default:
      return "debug";
  }
}

function isPretty(): boolean {
  const env = getEnv();
  if (env.LOG_PRETTY) return env.LOG_PRETTY === "true";
  return env.NODE_ENV !== "production" && env.NODE_ENV !== "test";
}

function buildOptions(): pino.LoggerOptions {
  return {
    level: getEnv().LOG_LEVEL ?? defaultLevel(),
    redact: { paths: redactPaths, censor: "[REDACTED]" },
    serializers: { err: pino.stdSerializers.err },
    // pino's default level key is numeric (`"level":30`), which is compact but
    // means every consumer needs the mapping. Emit the name.
    formatters: {
      level: (label) => ({ level: label }),
    },
    hooks: {
      // The only place a message string can be intercepted. Both call shapes
      // matter: `log(msg)` and `log(mergeObject, msg)`.
      logMethod(args, method) {
        const messageIndex = typeof args[0] === "string" ? 0 : 1;
        const message = args[messageIndex];
        if (typeof message === "string") {
          args[messageIndex] = scrubMessage(message);
        }
        return method.apply(this, args);
      },
      // The finished line, so a key is caught wherever it sits: an error's
      // message or stack, a binding, any field at any depth.
      streamWrite: scrubApiKeys,
    },
  };
}

let rootLogger: Logger | null = null;

/**
 * Bumped whenever the root logger is replaced. The lazy component loggers
 * below memoise their child, and without a generation to compare against, a
 * test that swaps the root would be ignored by every module that had already
 * logged once.
 */
let generation = 0;

function createRootLogger(): Logger {
  const options = buildOptions();

  if (!isPretty()) {
    return pino(options);
  }

  // pino-pretty runs in a worker thread via pino.transport. It is a runtime
  // dependency rather than a dev one on purpose: a container that boots with
  // NODE_ENV unset would otherwise throw at first log line on a module it
  // could not resolve, which is a spectacularly bad way to fail.
  try {
    return pino(
      options,
      pino.transport({
        target: "pino-pretty",
        options: { colorize: true, translateTime: "SYS:HH:MM:ss.l" },
      }),
    );
  } catch {
    return pino(options);
  }
}

/**
 * The process-wide root logger, built on first use.
 *
 * Lazy for the same reason getRedis() is: this module is imported (directly or
 * transitively) by most of server/, and constructing a pretty-print transport
 * spawns a worker thread. Importing a module should not do that.
 */
export function getLogger(): Logger {
  rootLogger ??= createRootLogger();
  return rootLogger;
}

/**
 * A child logger carrying fixed bindings. This is the correlation-id
 * mechanism: every line a child emits carries its bindings, so
 * `jq 'select(.jobId=="1234")'` reconstructs one job's story out of an
 * interleaved stream.
 *
 * Call this once per unit of work (per request, per job), not per line.
 */
export function createLogger(bindings: Record<string, unknown>): Logger {
  return getLogger().child(bindings);
}

/**
 * Module-scoped logger for code that has no per-unit context — a `component`
 * binding is still enough to filter by.
 *
 * Returns a Proxy, not a Logger, and that is load-bearing. Roughly thirty
 * modules call this at module scope (`const log = componentLogger("cron")`),
 * which is the readable place for it — but a direct `getLogger().child(...)`
 * there would build the root logger at IMPORT time, spawning the pino-pretty
 * worker thread as a side effect of importing a module. That is the same
 * failure server/infra/redis.ts exists to have fixed, and it would reintroduce
 * it for every unit test that imports a processor to call one pure helper.
 *
 * The Proxy defers construction to the first log call and re-resolves when the
 * root is replaced, which is what lets a test capture output from a module it
 * imported earlier. Methods are bound to the resolved logger because pino's
 * level methods read `this`; returning them unbound would make `log.info(...)`
 * execute with `this` set to the Proxy.
 *
 * (`queues` in server/workers/queues.ts uses the same trick for the same
 * reason, so this is a house pattern rather than a one-off.)
 */
export function componentLogger(component: string): Logger {
  let bound: Logger | null = null;
  let boundGeneration = -1;

  const resolve = (): Logger => {
    if (bound === null || boundGeneration !== generation) {
      bound = getLogger().child({ component });
      boundGeneration = generation;
    }
    return bound;
  };

  return new Proxy({} as Logger, {
    get: (_target, property) => {
      const logger = resolve();
      const value = Reflect.get(logger, property) as unknown;
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(logger)
        : value;
    },
    has: (_target, property) => Reflect.has(resolve(), property),
    ownKeys: () => Reflect.ownKeys(resolve()),
    getOwnPropertyDescriptor: (_target, property) =>
      Reflect.getOwnPropertyDescriptor(resolve(), property),
  });
}

/** Test seam: drop the memoised logger so a test can vary env or destination. */
export function __resetLoggerForTests(): void {
  rootLogger = null;
  generation += 1;
}

/**
 * Test seam: install a logger that the whole process — including modules that
 * already captured a component logger — will log through. See
 * server/test/log-capture.ts, which is what tests should actually use.
 */
export function __setLoggerForTests(logger: Logger): void {
  rootLogger = logger;
  generation += 1;
}

/**
 * Test seam: a logger writing to a caller-supplied destination, built with the
 * exact production options. The redaction test asserts against this rather
 * than a hand-rolled pino instance, so it fails if the real config drifts.
 */
export function __createLoggerForTests(destination: pino.DestinationStream) {
  return pino({ ...buildOptions(), level: "trace" }, destination);
}
