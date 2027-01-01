import { authClient } from "~/lib/auth-client";
import type { SessionData } from "~~/shared/types/session";

/**
 * Why the session could not be checked. Not the same as "signed out": the
 * person gets the error page, never the login page, and nothing behind the
 * check is rendered.
 */
export function sessionUnavailable(cause: unknown) {
  return createError({
    statusCode: 503,
    statusMessage: "Service Unavailable",
    fatal: true,
    cause,
  });
}

/**
 * Reads the session for a route middleware or a data loader. Resolves to null
 * only when nobody is signed in; any other failure throws `sessionUnavailable`.
 *
 * Call it at the top of the middleware, before the first `await`: it needs the
 * request of the page being rendered.
 *
 * On the server the answer comes from inside the process (see
 * server/utils/ssr-session.ts). Over HTTP, which is the way in the browser,
 * Better Auth's own client asks.
 */
export function useSessionCheck(): () => Promise<SessionData | null> {
  const event = useRequestEvent();
  const loader = event?.context.loadSession;
  const headers =
    event && !loader
      ? (useRequestHeaders(["cookie"]) as Record<string, string>)
      : undefined;

  return async () => {
    if (loader) {
      try {
        return await loader();
      } catch (cause) {
        throw sessionUnavailable(cause);
      }
    }

    let answer: Awaited<ReturnType<typeof authClient.getSession>>;
    try {
      answer = await authClient.getSession({
        fetchOptions: {
          ...(headers ? { headers } : {}),
          cache: "no-store",
        },
      });
    } catch (cause) {
      throw sessionUnavailable(cause);
    }
    // 401 is how Better Auth's client words "no session"; every other error is
    // a check that did not happen.
    if (answer.error && answer.error.status !== 401) {
      throw sessionUnavailable(answer.error);
    }
    return (answer.data as SessionData | null) ?? null;
  };
}
