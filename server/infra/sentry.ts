import type * as SentryNode from "@sentry/node";

import { getEnv } from "./env";
import { componentLogger, scrubApiKeys, scrubMessage } from "./logger";
import { redactPath } from "./redact-path";
import { scrubAccountData } from "./scrub-account-data";

/**
 * Error tracking, pointed at a self-hosted GlitchTip.
 *
 * GlitchTip rather than sentry.io: it speaks the Sentry ingest protocol, so
 * `@sentry/node` is the client either way, and it is AGPL and runs in the same
 * compose file as everything else here. Nothing in this module is
 * Sentry-SaaS-specific; set SENTRY_DSN to a GlitchTip project DSN and it
 * works. Self-hosted Sentry works too, at rather more RAM.
 *
 * ## Inert without a DSN, and inert means inert
 *
 * Most deployments of this app will run no collector at all. For them this
 * module must cost exactly nothing, so "no DSN" is checked BEFORE the SDK is
 * imported, and the import is dynamic for that reason alone.
 *
 * `Sentry.init()` with an undefined DSN does not send events, but that is not
 * the same as free: the SDK's default integrations patch http/https, register
 * ESM loader hooks and install OpenTelemetry instrumentation at init time, and
 * it is roughly 3 MB of module graph to evaluate. `initErrorTracking()`
 * returning early means none of that is loaded, let alone installed, and
 * `captureError()` on an uninitialised module is a null check.
 *
 * The consequence to keep in mind: everything is manual capture. There is no
 * automatic breadcrumb trail and no tracing, because the auto-instrumentation
 * that provides those has to be installed before anything else is imported,
 * and that requirement is incompatible with "costs nothing when unset". The
 * trade is deliberate — the logs carry the same correlation ids, so a Sentry
 * event links back to them by `requestId` / `jobId`.
 */

type SentryModule = typeof SentryNode;

let sentry: SentryModule | null = null;
let initPromise: Promise<boolean> | null = null;

export interface ErrorContext {
  /** Correlation id — `requestId` for HTTP, `jobId` for BullMQ. Both are tags. */
  requestId?: string;
  jobId?: string;
  /** Free-form structured context; scrubbed before send. */
  tags?: Record<string, string | number | boolean | undefined>;
  extra?: Record<string, unknown>;
}

/** True when a DSN is configured. Cheap; safe to call per request. */
export function isErrorTrackingEnabled(): boolean {
  return Boolean(getEnv().SENTRY_DSN);
}

/**
 * Keys whose values never leave this process, mirroring the pino redaction
 * list. beforeSend is the last gate before the payload crosses the network, so
 * it repeats the check rather than trusting the call sites.
 */
const SECRET_KEY =
  /(authorization|cookie|password|secret|token|api[-_]?key|dsn|credential|connection[-_]?string)/i;

/**
 * API keys have no depth limit: stack frame variables sit far below it. Each
 * object is visited once, so cycles end; class instances are left alone.
 */
function scrubApiKeysDeep(
  value: unknown,
  seen = new Map<object, unknown>(),
): unknown {
  if (typeof value === "string") return redactPath(scrubApiKeys(value));
  if (value === null || typeof value !== "object") return value;
  const done = seen.get(value);
  if (done) return done;

  const isArray = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (!isArray && prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  const copy = (isArray ? [] : {}) as Record<string, unknown>;
  seen.set(value, copy);
  for (const [key, entry] of Object.entries(value)) {
    copy[scrubApiKeys(key)] = scrubApiKeysDeep(entry, seen);
  }
  return copy;
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactPath(scrubMessage(value));
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) return scrubApiKeysDeep(value);
  if (Array.isArray(value))
    return value.map((item) => scrubValue(item, depth + 1));

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    result[scrubApiKeys(key)] = SECRET_KEY.test(key)
      ? "[REDACTED]"
      : scrubValue(entry, depth + 1);
  }
  return result;
}

/**
 * Exported for the scrubbing test. Takes and returns the SDK's event shape
 * loosely so this module still type-checks with the SDK unloaded.
 *
 * Request bodies are dropped, not scrubbed: they arrive as one string and
 * carry invitation tokens, passwords and customer URLs. So are the event's
 * `user` and the request's cookies. Account data (e-mail addresses, names,
 * user ids, the values a database error quotes) is removed everywhere else;
 * see scrub-account-data.ts.
 */
export function scrubEvent<T>(event: T): T {
  const scrubbed = scrubAccountData(scrubValue(event)) as {
    user?: unknown;
    request?: { data?: unknown; cookies?: unknown };
  } | null;
  if (scrubbed && typeof scrubbed === "object") {
    delete scrubbed.user;
    if (scrubbed.request) {
      delete scrubbed.request.data;
      delete scrubbed.request.cookies;
    }
  }
  return scrubbed as T;
}

/**
 * Initialise error tracking. Called once per process: from the Nitro plugin
 * (server/plugins/01-request-logging.ts) and from server/workers/index.ts.
 *
 * Resolves `false` when no DSN is set, having imported nothing.
 */
export function initErrorTracking(
  entryPoint: "server" | "worker",
): Promise<boolean> {
  initPromise ??= start(entryPoint);
  return initPromise;
}

async function start(entryPoint: "server" | "worker"): Promise<boolean> {
  const env = getEnv();
  if (!env.SENTRY_DSN) return false;

  const log = componentLogger("sentry");

  try {
    const loaded: SentryModule = await import("@sentry/node");

    loaded.init({
      dsn: env.SENTRY_DSN,
      environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV ?? "development",
      release: env.SENTRY_RELEASE,
      // PII off. This app's request bodies contain customer URLs and its
      // headers contain session cookies; neither belongs in an error tracker.
      sendDefaultPii: false,
      // Errors only. Tracing needs the auto-instrumentation this module
      // deliberately does not install (see the header comment).
      tracesSampleRate: 0,
      // The SDK is loaded after the app, so the ESM loader hooks it would
      // register cannot instrument anything already imported. Registering them
      // anyway costs startup time and prints a warning on some Node versions.
      registerEsmLoaderHooks: false,
      initialScope: { tags: { entryPoint } },
      beforeSend: (event) => scrubEvent(event),
      beforeSendTransaction: (event) => scrubEvent(event),
    });

    sentry = loaded;
    log.info({ entryPoint }, "error tracking enabled");
    return true;
  } catch (err) {
    // A broken collector must never take the process down with it.
    log.error({ err }, "failed to initialise error tracking");
    return false;
  }
}

/**
 * Report an error. A no-op — not a throw, not a warning — when tracking is off.
 *
 * Deliberately fire-and-forget: no call site should await an HTTP round trip
 * to a collector on its error path.
 */
export function captureError(error: unknown, context: ErrorContext = {}): void {
  if (!sentry) return;

  try {
    sentry.withScope((scope) => {
      if (context.requestId) scope.setTag("requestId", context.requestId);
      if (context.jobId) scope.setTag("jobId", context.jobId);
      for (const [key, value] of Object.entries(context.tags ?? {})) {
        if (value !== undefined) scope.setTag(key, String(value));
      }
      if (context.extra) {
        scope.setContext("extra", scrubEvent(context.extra));
      }
      sentry?.captureException(error);
    });
  } catch {
    // Reporting an error must not become an error.
  }
}

/** Flush pending events on shutdown. Resolves immediately when disabled. */
export async function flushErrorTracking(timeoutMs = 2_000): Promise<void> {
  if (!sentry) return;
  try {
    await sentry.flush(timeoutMs);
  } catch {
    /* ignore */
  }
}

/** Test seam: assert that nothing was loaded. */
export function __getSentryForTests(): SentryModule | null {
  return sentry;
}

/** Test seam: drop init state so a test can vary SENTRY_DSN. */
export function __resetSentryForTests(): void {
  sentry = null;
  initPromise = null;
}
