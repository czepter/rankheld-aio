import { applyClientAddress } from "#server/utils/client-address";

/**
 * Resolves the client address before any route or middleware runs, the
 * nuxt-security limiter included: see server/utils/client-address.ts.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    applyClientAddress(event);
  });
});
