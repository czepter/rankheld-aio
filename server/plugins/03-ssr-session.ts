import { createSessionLoader, lookupSession } from "#server/utils/ssr-session";

/**
 * Hands the page renderer a way to read the session without leaving the
 * process. Nothing is looked up here: the loader runs when a route middleware
 * asks for it. It lives on the request context, which the browser cannot set.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    event.context.loadSession = createSessionLoader(event, lookupSession);
  });
});
