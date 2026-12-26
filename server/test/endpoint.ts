import {
  createError,
  defineEventHandler,
  getHeader,
  getQuery,
  getValidatedQuery,
  getRequestIP,
  getRequestURL,
  getRouterParam,
  getRouterParams,
  readBody,
  readValidatedBody,
  setResponseHeader,
  setResponseStatus,
  type EventHandler,
  type H3Event,
} from "h3";

/**
 * Endpoint modules call Nitro's auto-imported helpers, which do not exist under
 * Vitest. Installing the real h3 implementations as globals lets an endpoint be
 * imported and invoked in-process, with genuine h3 semantics rather than fakes.
 */
export function installNitroGlobals() {
  const globals = {
    defineEventHandler,
    createError,
    getQuery,
    getValidatedQuery,
    getRouterParam,
    getRouterParams,
    readBody,
    readValidatedBody,
    setResponseStatus,
    setResponseHeader,
    getHeader,
    getRequestIP,
    getRequestURL,
  } as const;

  for (const [name, fn] of Object.entries(globals)) {
    (globalThis as Record<string, unknown>)[name] ??= fn;
  }
}

type CallOptions = {
  params?: Record<string, string>;
  query?: Record<string, string>;
  method?: string;
  body?: unknown;
  /** Extra request headers, lower-cased by the caller. */
  headers?: Record<string, string>;
  /** The address the connection comes from; none for a call made in process. */
  peer?: string;
  /** Whether the client has closed the connection, asked as `res.destroyed`. */
  clientGone?: () => boolean;
};

/**
 * Minimal H3Event good enough for read endpoints: router params, query string,
 * headers and method. Write endpoints additionally pass `body`, which is
 * exposed via `event._requestBody` — the same short-circuit h3's own
 * `readRawBody` checks before falling back to streaming `node.req` — so
 * `readBody`/`readValidatedBody` resolve it without a real request stream.
 * `content-type` is pinned to `application/json` because that's the only
 * content type any endpoint under characterization here sends.
 */
function buildEvent(
  options: CallOptions,
  responseHeaders: Record<string, string>,
): H3Event {
  const query = new URLSearchParams(options.query ?? {}).toString();
  const path = `/api/test${query ? `?${query}` : ""}`;
  const method =
    options.method ?? (options.body !== undefined ? "POST" : "GET");

  const event = {
    method,
    path,
    // As in h3, where `event.headers` mirrors the request's.
    headers: new Headers(options.headers ?? {}),
    context: { params: options.params ?? {} },
    _requestBody: options.body,
    node: {
      req: {
        method,
        url: path,
        socket: options.peer ? { remoteAddress: options.peer } : {},
        headers: {
          "content-type": "application/json",
          ...(options.headers ?? {}),
        },
      },
      res: {
        statusCode: 200,
        setHeader: (name: string, value: string) => {
          responseHeaders[name.toLowerCase()] = String(value);
        },
        getHeader: (name: string) => responseHeaders[name.toLowerCase()],
        get destroyed() {
          return options.clientGone?.() ?? false;
        },
      },
    },
  };

  return event as unknown as H3Event;
}

export async function callEndpoint<T>(
  handler: EventHandler,
  options: CallOptions = {},
): Promise<T> {
  return (await handler(buildEvent(options, {}))) as T;
}

/**
 * As callEndpoint, but also reports what the handler did to the *response*.
 * Endpoints that signal through the status code rather than the body — the
 * health endpoints answer 503 with a body that is otherwise well-formed JSON —
 * are untestable through callEndpoint alone, which discards the event.
 */
export async function callEndpointWithResponse<T>(
  handler: EventHandler,
  options: CallOptions = {},
): Promise<{ body: T; statusCode: number; headers: Record<string, string> }> {
  const headers: Record<string, string> = {};
  const event = buildEvent(options, headers);
  const body = (await handler(event)) as T;
  return { body, statusCode: event.node.res.statusCode ?? 200, headers };
}

/**
 * Stubs the session for the mocked #server/utils/auth module. The calling test
 * file must declare vi.mock("#server/utils/auth", ...) itself — vi.mock is
 * hoisted per module and cannot be applied from a helper.
 *
 * This module is ESM (no `require` available), so the auth module is loaded
 * via dynamic import rather than the brief's `require(...)` sketch.
 */
export async function mockSession(userId: string | null) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };

  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue(userId ? { user: { id: userId } } : null);
}
