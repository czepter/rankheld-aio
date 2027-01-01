import type { H3Event } from "h3";

import {
  AUTH_PRIVATE_NO_STORE,
  shouldSetPrivateNoStore,
} from "~~/shared/utils/auth-cache-routes";

function applyPrivateNoStore(event: H3Event): void {
  const path = event.path ?? "";
  if (!shouldSetPrivateNoStore(path)) return;
  const res = event.node?.res;
  if (!res || res.headersSent) return;
  const existing = res.getHeader?.("cache-control");
  const existingStr = Array.isArray(existing)
    ? existing.join(", ")
    : typeof existing === "string"
      ? existing
      : "";
  if (existingStr.toLowerCase().includes("no-store")) return;
  res.setHeader("cache-control", AUTH_PRIVATE_NO_STORE);
}

/**
 * Ensures authenticated pages and their API data responses carry
 * `Cache-Control: private, no-store`, while leaving public pages and static
 * assets cacheable.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    applyPrivateNoStore(event);
  });
  nitroApp.hooks.hook("beforeResponse", (event) => {
    applyPrivateNoStore(event);
  });
});
