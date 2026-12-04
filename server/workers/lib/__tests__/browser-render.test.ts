import { describe, expect, it, vi } from "vitest";

import { createRenderer, createRequestGuard } from "../browser-render";
import type { DevtoolsConnection, DevtoolsEvent } from "../devtools-connection";

const PUBLIC = "93.184.216.34";
const PRIVATE_NAMES: Record<string, string> = {
  timescaledb: "172.18.0.2",
  redis: "172.18.0.3",
  "internal.test": "10.0.0.5",
};

const resolver = () =>
  vi.fn(async (host: string) => {
    if (host === "unknown.test") {
      throw Object.assign(new Error("nope"), { code: "ENOTFOUND" });
    }
    return [PRIVATE_NAMES[host] ?? PUBLIC];
  });

/** What the spec names, plus the same hosts on an allowed port. */
const INTERNAL = [
  "http://timescaledb:5432/",
  "http://redis:6379/",
  "http://169.254.169.254/",
  "http://redis/",
  "https://internal.test/",
];

/**
 * A browser that, on navigation, reports each of `requests` as paused and
 * "sends" only those the renderer lets through. The first one is the document.
 */
function fakeBrowser(requests: string[]) {
  const calls: {
    method: string;
    params: Record<string, unknown>;
    sessionId?: string;
  }[] = [];
  const sent: string[] = [];
  const refused: string[] = [];
  const listeners: ((event: DevtoolsEvent) => void)[] = [];
  const decisions = new Map<string, (allowed: boolean) => void>();
  let markClosed = () => {};
  const closed = new Promise<void>((done) => (markClosed = done));
  const emit = (event: DevtoolsEvent) => listeners.forEach((l) => l(event));

  // The first request is the page's own document, the rest are subresources.
  const pause = (url: string, index: number) =>
    new Promise<boolean>((done) => {
      const requestId = `r${index}`;
      decisions.set(requestId, done);
      emit({
        method: "Fetch.requestPaused",
        params: {
          requestId,
          request: { url },
          frameId: "main",
          resourceType: index === 0 ? "Document" : "Script",
        },
      });
    }).then((allowed) => {
      (allowed ? sent : refused).push(url);
      return allowed;
    });

  const connection: DevtoolsConnection = {
    async send(method, params = {}, sessionId) {
      calls.push({ method, params, ...(sessionId && { sessionId }) });
      if (
        method === "Fetch.continueRequest" ||
        method === "Fetch.failRequest"
      ) {
        decisions.get(params.requestId as string)?.(
          method === "Fetch.continueRequest",
        );
        return {};
      }
      if (method === "Target.createTarget") return { targetId: "t" };
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "main" } } };
      }
      if (method === "Target.attachToTarget") return { sessionId: "s" };
      if (method === "Browser.getVersion") {
        return { userAgent: "Mozilla/5.0 HeadlessChrome/150.0" };
      }
      if (method === "Page.navigate") {
        const [document, ...rest] = requests;
        if (!(await pause(document!, 0))) {
          return { errorText: "net::ERR_BLOCKED_BY_CLIENT" };
        }
        await Promise.all(rest.map((url, i) => pause(url, i + 1)));
        emit({ method: "Page.loadEventFired", params: {}, sessionId: "s" });
        return {};
      }
      if (method === "Runtime.evaluate") {
        const value =
          params.expression === "location.href"
            ? requests[0]
            : "<html>rendered</html>";
        return { result: { value } };
      }
      return {};
    },
    on: (listener) => void listeners.push(listener),
    closed,
    close: () => markClosed(),
  };

  return { connection, calls, sent, refused };
}

const render = (
  browser: ReturnType<typeof fakeBrowser>,
  {
    resolve = resolver(),
    signal = new AbortController().signal,
    url = "https://example.com/",
  } = {},
) =>
  createRenderer({ connect: async () => browser.connection, resolve })({
    endpoint: "ws://browserless:3000/",
    headers: {},
    url,
    signal,
  });

const methods = (browser: ReturnType<typeof fakeBrowser>) =>
  browser.calls.map((call) => call.method);

describe("rendering a page", () => {
  it("returns the rendered document and closes the browser", async () => {
    const browser = fakeBrowser(["https://example.com/"]);

    await expect(render(browser)).resolves.toEqual({
      html: "<html>rendered</html>",
    });
    expect(methods(browser).at(-1)).toBe("Browser.close");
  });

  it("pauses requests for the whole browser before anything is loaded", async () => {
    const browser = fakeBrowser(["https://example.com/"]);

    await render(browser);

    expect(methods(browser)[0]).toBe("Fetch.enable");
    expect(browser.calls[0]!.params).toEqual({
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
    });
  });

  it("does not announce itself as headless", async () => {
    const browser = fakeBrowser(["https://example.com/"]);

    await render(browser);

    expect(browser.calls).toContainEqual({
      method: "Emulation.setUserAgentOverride",
      params: { userAgent: "Mozilla/5.0 Chrome/150.0" },
      sessionId: "s",
    });
  });

  it("drives the page through its own session", async () => {
    const browser = fakeBrowser(["https://example.com/"]);

    await render(browser);

    for (const method of ["Page.navigate", "Runtime.evaluate"]) {
      expect(browser.calls.find((c) => c.method === method)?.sessionId).toBe(
        "s",
      );
    }
  });

  it.each(INTERNAL)("aborts %s as a subresource", async (url) => {
    const browser = fakeBrowser(["https://example.com/", url]);

    await render(browser);

    expect(browser.refused).toEqual([url]);
    expect(browser.sent).toEqual(["https://example.com/"]);
  });

  // That Chromium pauses a request again for every redirect hop cannot be
  // shown with a fake; it was measured (ADR-011). This covers the answer.
  it.each(INTERNAL)("refuses the hop of a redirect to %s", async (url) => {
    const browser = fakeBrowser([
      "https://example.com/",
      "https://example.com/redirects",
      url,
    ]);

    await render(browser);

    expect(browser.refused).toEqual([url]);
  });

  it.each(INTERNAL)("fails when the document itself is %s", async (url) => {
    const browser = fakeBrowser([url]);

    await expect(render(browser, { url })).rejects.toThrow(
      "Browserless navigation failed: net::ERR_BLOCKED_BY_CLIENT",
    );
    expect(browser.sent).toEqual([]);
    expect(methods(browser)).toContain("Browser.close");
  });

  it("stops when the signal aborts, and still closes the browser", async () => {
    const browser = fakeBrowser(["https://example.com/"]);
    const abort = new AbortController();
    abort.abort(new Error("too slow"));

    await expect(render(browser, { signal: abort.signal })).rejects.toThrow(
      "too slow",
    );
    expect(methods(browser)).toContain("Browser.close");
  });
});

describe("a render with rules of its own", () => {
  const withRules = (
    browser: ReturnType<typeof fakeBrowser>,
    mayNavigate: (url: string) => Promise<boolean>,
  ) =>
    createRenderer({
      connect: async () => browser.connection,
      resolve: resolver(),
    })({
      endpoint: "ws://browserless:3000/",
      headers: {},
      url: "https://example.com/",
      signal: new AbortController().signal,
      userAgent: "Audit/1.0",
      mayNavigate,
    });

  it("asks about the page's documents only, and names where it ended", async () => {
    const browser = fakeBrowser([
      "https://example.com/",
      "https://cdn.example/a.js",
    ]);
    const mayNavigate = vi.fn(async () => true);

    await expect(withRules(browser, mayNavigate)).resolves.toEqual({
      html: "<html>rendered</html>",
      url: "https://example.com/",
    });
    expect(mayNavigate.mock.calls).toEqual([["https://example.com/"]]);
    expect(browser.sent).toEqual([
      "https://example.com/",
      "https://cdn.example/a.js",
    ]);
    expect(browser.calls).toContainEqual({
      method: "Emulation.setUserAgentOverride",
      params: { userAgent: "Audit/1.0" },
      sessionId: "s",
    });
  });

  it("sends no document that is refused", async () => {
    const browser = fakeBrowser(["https://example.com/"]);

    await expect(withRules(browser, async () => false)).rejects.toThrow(
      "net::ERR_BLOCKED_BY_CLIENT",
    );
    expect(browser.sent).toEqual([]);
  });
});

describe("the request guard", () => {
  it("looks a host up once however many requests go to it", async () => {
    const resolve = resolver();
    const guard = createRequestGuard(resolve);

    await Promise.all([
      guard("https://example.com/a.js"),
      guard("https://example.com/b.png"),
      guard("https://other.example/c"),
    ]);

    expect(resolve.mock.calls.map(([host]) => host).sort()).toEqual([
      "example.com",
      "other.example",
    ]);
  });

  it.each([
    "https://user:secret@example.com/",
    "https://example.com:8443/",
    "ftp://example.com/",
    "file:///etc/passwd",
    "chrome-extension://abc/script.js",
    "http://unknown.test/",
    "not a url",
    "",
  ])("refuses %j", async (url) => {
    await expect(createRequestGuard(resolver())(url)).resolves.toBe(false);
  });

  it("stops looking hosts up after 200 of them", async () => {
    const resolve = resolver();
    const guard = createRequestGuard(resolve);

    const answers = await Promise.all(
      Array.from({ length: 250 }, (_, i) => guard(`https://h${i}.example/`)),
    );

    expect(resolve).toHaveBeenCalledTimes(200);
    expect(answers.filter(Boolean)).toHaveLength(200);
  });

  it("runs two lookups at a time, across renders", async () => {
    let running = 0;
    let most = 0;
    const resolve = async () => {
      most = Math.max(most, ++running);
      await new Promise((done) => setTimeout(done, 5));
      running -= 1;
      return [PUBLIC];
    };
    const first = createRequestGuard(resolve);
    const second = createRequestGuard(resolve);

    await Promise.all(
      [first, second].flatMap((guard) =>
        [1, 2, 3].map((i) => guard(`https://h${i}.example/`)),
      ),
    );

    expect(most).toBe(2);
  });

  it("drops lookups once the render is over", async () => {
    const resolve = resolver();
    const over = new AbortController();
    over.abort();

    await expect(
      createRequestGuard(resolve, over.signal)("https://example.com/"),
    ).resolves.toBe(false);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("refuses when the lookup itself fails", async () => {
    const guard = createRequestGuard(async () => {
      throw new Error("resolver down");
    });

    await expect(guard("https://example.com/")).resolves.toBe(false);
  });

  it.each(["data:text/css,a{}", "blob:https://example.com/1", "about:blank"])(
    "lets %s through, which never leaves the browser",
    async (url) => {
      await expect(createRequestGuard(resolver())(url)).resolves.toBe(true);
    },
  );

  it.each([
    "https://example.com/api/send",
    "https://example.com/api/collect?v=1",
    "https://www.google-analytics.com/g/collect?v=2",
    "https://plausible.io/api/event",
    "https://example.com/matomo.php?x=1",
    "https://eu.posthog.com/capture",
    "https://api.segment.io/v1/t",
    "https://api2.amplitude.com/2/httpapi",
    "https://www.clarity.ms/tag/x",
  ])("keeps the render out of analytics: %s", async (url) => {
    await expect(createRequestGuard(resolver())(url)).resolves.toBe(false);
  });
});
