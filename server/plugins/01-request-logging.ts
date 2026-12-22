import { createId } from "@paralleldrive/cuid2";
import type { H3Event } from "h3";

import { createLogger, getLogger } from "#server/infra/logger";
import { redactError, redactPath } from "#server/infra/redact-path";
import { captureError, initErrorTracking } from "#server/infra/sentry";

/**
 * Request correlation and access logging.
 *
 * Numbered 01 so it runs after 00-validate-env.ts: this plugin reads
 * configuration (the log level, the Sentry DSN), and reading configuration
 * before the check that it is valid is how you get a confusing error instead
 * of the one naming the variable.
 *
 * ## The correlation id
 *
 * An inbound `X-Request-Id` wins if present. That is not politeness — behind
 * Coolify's proxy the id assigned at the edge is the only thing that ties this
 * app's line to the proxy's, and minting a fresh one here would break the
 * chain at exactly the hop where it matters. Absent a header we mint a cuid2,
 * the same id generator the rest of the app uses.
 *
 * The id goes three places: `event.context.requestId` (for handlers),
 * `event.context.logger` (a child logger, so handlers get correlation for
 * free) and the `X-Request-Id` response header (so a user reporting "it broke"
 * can be joined to a log line from their screenshot).
 *
 * ## One line per request, at completion
 *
 * Not two. A request-received line plus a request-completed line doubles
 * volume to tell you the same thing, and the received line is only useful for
 * requests that never complete — which the completion line's absence already
 * tells you. Level is derived from the status: 5xx errors, 4xx warns,
 * everything else info, and the health probes debug because Docker polls
 * /api/health every 15 seconds forever and that is 5,760 lines a day of
 * "still fine".
 */

/** Probe endpoints, logged at debug so container healthchecks stay silent. */
const QUIET_PATHS = new Set([
  "/api/health",
  "/api/health/live",
  "/api/health/worker",
]);

/**
 * h3 hangs arbitrary properties off `event.context`; declaring them keeps
 * `event.context.logger` typed at the ~200 call sites that will use it.
 */
declare module "h3" {
  interface H3EventContext {
    requestId?: string;
    logger?: ReturnType<typeof createLogger>;
  }
}

function pathOf(event: H3Event): string {
  const raw = event.path ?? "";
  const queryIndex = raw.indexOf("?");
  return redactPath(queryIndex === -1 ? raw : raw.slice(0, queryIndex));
}

export default defineNitroPlugin((nitroApp) => {
  // Fire-and-forget: a collector that is slow to reach must not delay boot.
  // Resolves to false immediately when no DSN is set, having imported nothing.
  void initErrorTracking("server");

  const started = new WeakMap<H3Event, number>();

  nitroApp.hooks.hook("request", (event) => {
    const inbound = event.node.req.headers["x-request-id"];
    const requestId =
      (typeof inbound === "string" && inbound.trim() !== ""
        ? inbound.slice(0, 128)
        : undefined) ?? createId();

    event.context.requestId = requestId;
    event.context.logger = createLogger({ requestId });
    started.set(event, Date.now());

    // Echoed unconditionally, including on the error path, which is the only
    // path where anyone actually goes looking for it.
    event.node.res.setHeader("x-request-id", requestId);
  });

  nitroApp.hooks.hook("afterResponse", (event) => {
    const startedAt = started.get(event);
    started.delete(event);

    const path = pathOf(event);
    const status = event.node.res.statusCode;
    const log = event.context.logger ?? getLogger();

    const level = QUIET_PATHS.has(path)
      ? "debug"
      : status >= 500
        ? "error"
        : status >= 400
          ? "warn"
          : "info";

    log[level](
      {
        method: event.method,
        path,
        status,
        durationMs:
          startedAt === undefined ? undefined : Date.now() - startedAt,
      },
      "request completed",
    );
  });

  nitroApp.hooks.hook("error", (error, { event }) => {
    const log = event?.context.logger ?? getLogger();
    const path = event ? pathOf(event) : undefined;

    // The error can carry the address as well (Nuxt's 404 holds it in the
    // message, statusMessage, stack and data.path), so it is redacted like
    // `path` is. The tracker below gets the same copy.
    const safeError = redactError(error);

    log.error(
      { err: safeError, method: event?.method, path },
      "request failed",
    );

    // 4xx is the client's problem (scanner 404s, rate-limit 429s, 401s) and
    // buried the real 5xx in the tracker; the log line above still has them.
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return;

    captureError(safeError, {
      requestId: event?.context.requestId,
      tags: { method: event?.method, path },
    });
  });
});
