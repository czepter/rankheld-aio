import { getRequestIP } from "h3";

import {
  findShareLink,
  getSharePayload,
  shareFailureData,
} from "#server/services/share/resolve";
import { handleSecretUrlError } from "#server/utils/service-error-http";
import { shareRetryAfterSeconds } from "#server/utils/share-rate-limit";

import type { H3Event } from "h3";

/*
 * Refusals are returned, not thrown: Nitro's error answer replaces the
 * Cache-Control header and repeats the request URL, token included, in the body.
 */
function notFound(event: H3Event) {
  setResponseStatus(event, 404);
  return { error: "share_not_found" as const };
}

function tooMany(event: H3Event, seconds: number) {
  setResponseStatus(event, 429);
  setResponseHeader(event, "retry-after", seconds);
  return { error: "rate_limited" as const };
}

/**
 * The one public route of share links: no session. The token in the path is the
 * credential; the link row decides what is shown. The one query parameter,
 * `area`, only picks among the areas a project link shares.
 *
 * The client address is read as the rest of the app reads it (nuxt-security's
 * limiter): the first `X-Forwarded-For` entry, which the reverse proxy sets,
 * else the socket. A server-side render calls this route in process, with the
 * visitor's forwarded headers but no socket; without a proxy there is then no
 * address, and only the per-link limit counts, so that visitors do not share
 * one bucket.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, "cache-control", "private, no-store");
  setResponseHeader(event, "x-robots-tag", "noindex, nofollow");
  setResponseHeader(event, "referrer-policy", "no-referrer");

  /* Set once the link is known and allowed: a failure after that carries it. */
  let failure: ReturnType<typeof shareFailureData> = null;
  try {
    const ip = getRequestIP(event, { xForwardedFor: true });
    if (ip) {
      const wait = await shareRetryAfterSeconds("ip", ip);
      if (wait !== null) return tooMany(event, wait);
    }

    const link = await findShareLink(getRouterParam(event, "token") ?? "");
    if (!link) return notFound(event);

    const wait = await shareRetryAfterSeconds("link", link.link.cuid);
    if (wait !== null) return tooMany(event, wait);

    const { area } = getQuery(event);
    const asked = typeof area === "string" ? area : undefined;
    failure = shareFailureData(link, asked);
    const payload = await getSharePayload(link, { area: asked });
    return payload ?? notFound(event);
  } catch (error) {
    handleSecretUrlError(error, failure ?? undefined);
  }
});
