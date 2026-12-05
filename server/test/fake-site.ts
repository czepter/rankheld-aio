import { Readable } from "node:stream";

import { createSafeFetch } from "#server/infra/outbound/safe-fetch";

export type Route = {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
};

export type Routes = Record<string, Route | (() => Route)>;

export function html(title: string, links: string[] = [], extra = ""): Route {
  const anchors = links.map((link) => `<a href="${link}">${link}</a>`).join("");
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1>${extra}<p>Words about ${title}.</p>${anchors}</body></html>`,
  };
}

export function redirect(location: string, status = 301): Route {
  return { status, headers: { location } };
}

export function text(body: string): Route {
  return { status: 200, headers: { "content-type": "text/plain" }, body };
}

/**
 * Websites served in memory behind the real `safeFetch`, so that URL checks,
 * redirects and body caps behave as they do for real. Unknown URLs are 404.
 */
export function fakeSite(routes: Routes) {
  const requests: { url: string; at: number; userAgent: string }[] = [];
  const fetch = createSafeFetch({
    resolve: async () => ["93.184.216.34"],
    connect: async (url, _address, { headers }) => {
      requests.push({
        url: url.href,
        at: Date.now(),
        userAgent: String((headers as Record<string, string>)["user-agent"]),
      });
      const found = routes[url.href];
      const route =
        typeof found === "function" ? found() : (found ?? { status: 404 });
      return {
        status: route.status ?? 200,
        headers: new Headers(route.headers),
        body: Readable.from(route.body ? [Buffer.from(route.body)] : []),
      };
    },
  });
  return {
    fetch,
    requests,
    paths: () => requests.map(({ url }) => new URL(url).pathname),
  };
}
