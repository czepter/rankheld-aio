import { Readable } from "node:stream";

import type { Connect } from "#server/infra/outbound/pinned-request";

/**
 * A `safeFetch` connection served by whatever `globalThis.fetch` is stubbed
 * with. Use as `createSafeFetch({ connect: connectViaGlobalFetch })`: URL
 * checks, the redirect loop and the body cap stay the real ones.
 */
export const connectViaGlobalFetch: Connect = async (
  url,
  _ip,
  { headers, signal },
) => {
  const response = await globalThis.fetch(url.href, {
    headers,
    signal,
    redirect: "manual",
  });
  return {
    status: response.status,
    headers: response.headers,
    body: response.body
      ? Readable.fromWeb(response.body as never)
      : Readable.from([]),
  };
};

/**
 * A browser render served by whatever `globalThis.fetch` is stubbed with, at
 * `<BROWSERLESS_URL>/content`. For processor tests; the renderer itself is
 * tested with a fake DevTools connection.
 */
export async function renderViaGlobalFetch({
  url,
}: {
  url: string;
}): Promise<{ html: string }> {
  const base = process.env.BROWSERLESS_URL?.replace(/\/+$/, "");
  const response = await globalThis.fetch(`${base}/content`, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    throw new Error(`Browserless error: ${response.status}`);
  }
  return { html: await response.text() };
}
