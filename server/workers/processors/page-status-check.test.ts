import { beforeEach, describe, it, expect, vi } from "vitest";

import {
  extractCanonicalHref,
  extractMetaRobotsContent,
  extractTitle,
  processPageStatusCheck,
} from "./page-status-check";

const mocks = vi.hoisted(() => {
  const loadPageForStatusCheck = vi.fn(async () => ({
    id: 191,
    projectId: 50,
    url: "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
    renderingMode: "dynamic",
  }));
  // Mirrors the real service's page-level-override-wins behavior — every
  // test here sets a concrete `renderingMode` on the mocked page, so the
  // project-fallback branch is never exercised.
  const resolveRenderingModeForPage = vi.fn(
    async (page: { renderingMode: string | null }) =>
      (page.renderingMode ?? "static") as "static" | "dynamic",
  );
  const updatePageAfterStatusCheck = vi.fn(async () => undefined);
  const recordPageStatusEvent = vi.fn(async () => undefined);
  const publishProjectEvent = vi.fn(async () => undefined);

  return {
    loadPageForStatusCheck,
    resolveRenderingModeForPage,
    updatePageAfterStatusCheck,
    recordPageStatusEvent,
    publishProjectEvent,
  };
});

vi.mock("#server/services/pages/status-check", () => ({
  loadPageForStatusCheck: mocks.loadPageForStatusCheck,
  resolveRenderingModeForPage: mocks.resolveRenderingModeForPage,
  updatePageAfterStatusCheck: mocks.updatePageAfterStatusCheck,
  recordPageStatusEvent: mocks.recordPageStatusEvent,
}));

vi.mock("#server/services/events/project-events", async (importActual) => {
  const actual =
    await importActual<
      typeof import("#server/services/events/project-events")
    >();

  return {
    ...actual,
    publishProjectEvent: mocks.publishProjectEvent,
  };
});

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));
vi.mock("#server/workers/lib/browser-render", async () => ({
  renderPage: (await import("#server/test/outbound")).renderViaGlobalFetch,
}));

vi.mock("#server/infra/outbound/safe-fetch", async (importActual) => {
  const actual =
    await importActual<typeof import("#server/infra/outbound/safe-fetch")>();
  const { connectViaGlobalFetch } = await import("#server/test/outbound");
  return {
    ...actual,
    safeFetch: actual.createSafeFetch({ connect: connectViaGlobalFetch }),
  };
});

describe("processPageStatusCheck", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;

    mocks.loadPageForStatusCheck.mockResolvedValue({
      id: 191,
      projectId: 50,
      url: "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
      renderingMode: "dynamic",
    });
    mocks.resolveRenderingModeForPage.mockImplementation(
      async (page: { renderingMode: string | null }) =>
        (page.renderingMode ?? "static") as "static" | "dynamic",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();

        if (url === "https://50mm-freunde.de/robots.txt") {
          return new Response(
            `
              User-agent: *
              Disallow: /admin/
              Allow: /
            `,
            {
              status: 200,
              headers: { "content-type": "text/plain" },
            },
          );
        }

        if (
          url ===
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/"
        ) {
          return new Response(
            `
              <html>
                <head>
                  <title>Spontane Sommerhochzeit</title>
                  <link rel="canonical" href="/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/" />
                  <meta name="robots" content="index, follow" />
                </head>
                <body>Wedding story</body>
              </html>
            `,
            {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            },
          );
        }

        throw new Error("Browserless connection failed");
      }),
    );
  });

  it("stores direct crawl signals for a dynamic page when Browserless fails", async () => {
    await expect(
      processPageStatusCheck({ data: { pageId: 191 } }),
    ).resolves.toEqual({ success: true });

    expect(mocks.updatePageAfterStatusCheck).toHaveBeenCalledWith(
      191,
      expect.objectContaining({
        statusCode: 200,
        canonicalUrl:
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
        metaRobots: "index, follow",
        title: "Spontane Sommerhochzeit",
        robotsBlocked: false,
      }),
    );
    expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        finalUrl:
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
        canonicalUrl:
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
        metaRobots: "index, follow",
        robotsBlocked: false,
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      50,
      expect.objectContaining({
        type: "page-status-check-complete",
        metadata: expect.objectContaining({
          status_code: 200,
          rendering_mode: "dynamic",
        }),
      }),
    );
  });

  it("takes a dynamic page's status from the static fetch, never from the browser", async () => {
    mocks.loadPageForStatusCheck.mockResolvedValueOnce({
      id: 191,
      projectId: 50,
      url: "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
      renderingMode: "dynamic",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();

        if (url === "https://50mm-freunde.de/robots.txt") {
          return new Response("User-agent: *\nAllow: /", { status: 200 });
        }

        if (
          url ===
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/"
        ) {
          return new Response(
            `
              <html>
                <head>
                  <title>Hochzeit Rittergut Positz</title>
                  <link rel="canonical" href="/story/hochzeit-rittergut-positz-jenny-kevin/" />
                  <meta name="robots" content="index, follow" />
                </head>
                <body>Wedding story</body>
              </html>
            `,
            {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            },
          );
        }

        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    await expect(
      processPageStatusCheck({ data: { pageId: 191 } }),
    ).resolves.toEqual({ success: true });

    expect(mocks.updatePageAfterStatusCheck).toHaveBeenCalledWith(
      191,
      expect.objectContaining({
        statusCode: 200,
        canonicalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        metaRobots: "index, follow",
      }),
    );
    expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        finalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        redirectChain: [],
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      50,
      expect.objectContaining({
        metadata: expect.objectContaining({
          status_code: 200,
          final_url:
            "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        }),
      }),
    );
  });

  it("records crawler failures without clearing the last successful page signals", async () => {
    mocks.loadPageForStatusCheck.mockResolvedValueOnce({
      id: 191,
      projectId: 50,
      url: "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
      renderingMode: "dynamic",
      statusCode: 200,
      canonicalUrl:
        "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
      metaRobots: "index, follow",
      title: "Spontane Sommerhochzeit",
      robotsBlocked: false,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("Browserless connection failed");
      }),
    );

    await expect(
      processPageStatusCheck({ data: { pageId: 191 } }),
    ).resolves.toEqual({ success: true });

    const updatePayload = mocks.updatePageAfterStatusCheck.mock
      .calls[0]?.[1] as Record<string, unknown>;
    expect(updatePayload).toEqual(
      expect.objectContaining({
        lastStatusCheckAt: expect.any(Date),
        updatedAt: expect.any(Date),
      }),
    );
    expect(updatePayload).not.toHaveProperty("statusCode");
    expect(updatePayload).not.toHaveProperty("canonicalUrl");
    expect(updatePayload).not.toHaveProperty("metaRobots");
    expect(updatePayload).not.toHaveProperty("title");
    expect(updatePayload).not.toHaveProperty("robotsBlocked");
    expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: null,
        errorMessage: "Browserless connection failed",
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      50,
      expect.objectContaining({
        type: "page-status-check-complete",
        metadata: expect.objectContaining({
          status_code: null,
          rendering_mode: "dynamic",
        }),
      }),
    );
  });

  it("stores the redirect response status when the checked URL redirects", async () => {
    mocks.loadPageForStatusCheck.mockResolvedValueOnce({
      id: 191,
      projectId: 50,
      url: "https://50mm-freunde.de/story/redirect-source/",
      renderingMode: "static",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();

        if (url === "https://50mm-freunde.de/story/redirect-source/") {
          return new Response(null, {
            status: 301,
            headers: {
              location: "/story/redirect-target/",
            },
          });
        }

        if (url === "https://50mm-freunde.de/story/redirect-target/") {
          return new Response(
            "<html><head><title>Redirect Target</title></head></html>",
            {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            },
          );
        }

        if (url === "https://50mm-freunde.de/robots.txt") {
          return new Response("User-agent: *\nAllow: /", { status: 200 });
        }

        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    await expect(
      processPageStatusCheck({ data: { pageId: 191 } }),
    ).resolves.toEqual({ success: true });

    expect(mocks.updatePageAfterStatusCheck).toHaveBeenCalledWith(
      191,
      expect.objectContaining({
        statusCode: 301,
      }),
    );
    expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 301,
        finalStatusCode: 200,
        redirectCount: 1,
        finalUrl: "https://50mm-freunde.de/story/redirect-target/",
        redirectChain: [
          {
            url: "https://50mm-freunde.de/story/redirect-source/",
            status: 301,
          },
          {
            url: "https://50mm-freunde.de/story/redirect-target/",
            status: 200,
          },
        ],
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      50,
      expect.objectContaining({
        type: "page-status-check-complete",
        metadata: expect.objectContaining({
          status_code: 301,
        }),
      }),
    );
  });

  describe("what a check writes", () => {
    const url = "https://50mm-freunde.de/preise/";

    const check = async (
      page: () => Response,
      renderingMode: "static" | "dynamic" = "static",
    ) => {
      mocks.loadPageForStatusCheck.mockResolvedValueOnce({
        id: 191,
        projectId: 50,
        url,
        renderingMode,
      });
      const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
        input.toString() === url
          ? page()
          : new Response("User-agent: *\nAllow: /"),
      );
      vi.stubGlobal("fetch", fetchMock);

      await processPageStatusCheck({ data: { pageId: 191 } });

      return {
        update: mocks.updatePageAfterStatusCheck.mock.calls[0]?.[1] as Record<
          string,
          unknown
        >,
        fetchMock,
      };
    };

    const html = (body: string, status = 200, headers: HeadersInit = {}) =>
      new Response(body, {
        status,
        headers: { "content-type": "text/html", ...headers },
      });

    it.each([404, 500])("keeps the stored signals on a %i", async (status) => {
      const { update } = await check(() => html("<title>Oops</title>", status));

      expect(update).toMatchObject({
        statusCode: status,
        finalStatusCode: status,
      });
      expect(update).not.toHaveProperty("title");
      expect(update).not.toHaveProperty("signalsCheckedAt");
    });

    it("keeps the stored signals for a non-HTML response", async () => {
      const { update } = await check(
        () =>
          new Response("%PDF", {
            headers: { "content-type": "application/pdf" },
          }),
      );

      expect(update).toMatchObject({ statusCode: 200 });
      expect(update).not.toHaveProperty("title");
    });

    it("writes null for a signal a read page does not have", async () => {
      const { update } = await check(() => html("<html></html>"));

      expect(update).toMatchObject({
        title: null,
        canonicalUrl: null,
        metaRobots: null,
        xRobotsTag: null,
        signalsCheckedAt: expect.any(Date),
      });
    });

    it("stores X-Robots-Tag", async () => {
      const { update } = await check(() =>
        html("<html></html>", 200, { "x-robots-tag": "noindex" }),
      );

      expect(update).toMatchObject({ xRobotsTag: "noindex" });
    });

    it("does not render an error page of a dynamic site", async () => {
      const { fetchMock } = await check(
        () => html("<title>Oops</title>", 500),
        "dynamic",
      );

      expect(
        fetchMock.mock.calls.filter(([input]) =>
          input.toString().includes("browserless"),
        ),
      ).toEqual([]);
    });
  });

  // Two `it.skip` stubs whose bodies were `expect(true).toBe(true)` used to
  // sit here — "should check page status code and final URL" and "should
  // track redirect chains correctly". Both are covered for real in
  // server/workers/processors/__tests__/page-status-check.characterization.itest.ts,
  // which has a whole `redirect chain tracking` describe block pinning the
  // single-hop, multi-hop and missing-Location cases against a database.
  // Deleted rather than left standing: a stub that asserts nothing still
  // reads as a passing test in every coverage tool.
});

describe("extractCanonicalHref", () => {
  it("returns an absolute canonical URL from a link tag", () => {
    expect(
      extractCanonicalHref(
        '<html><head><link rel="canonical" href="/story/hochzeit-im-kreuzgewoelbe-schoengleina/"></head></html>',
        "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
      ),
    ).toBe(
      "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    );
  });

  it("handles attributes in any order and ignores non-canonical links", () => {
    expect(
      extractCanonicalHref(
        '<link href="/feed.xml" rel="alternate"><link href="https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/" data-x="1" rel="canonical">',
        "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
      ),
    ).toBe(
      "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    );
  });

  it("returns null when the canonical href is missing or invalid", () => {
    expect(
      extractCanonicalHref(
        '<html><head><link rel="canonical"></head></html>',
        "https://50mm-freunde.de/",
      ),
    ).toBeNull();
    expect(
      extractCanonicalHref(
        '<html><head><link rel="canonical" href="javascript:alert(1)"></head></html>',
        "https://50mm-freunde.de/",
      ),
    ).toBeNull();
  });
});

describe("extractTitle", () => {
  it("returns the trimmed title text", () => {
    expect(
      extractTitle("<html><head><title>Hochzeitsfotograf Jena</title></head>"),
    ).toBe("Hochzeitsfotograf Jena");
  });

  it("is case-insensitive on the tag and ignores tag attributes", () => {
    expect(extractTitle('<TITLE data-x="y">Foo</TITLE>')).toBe("Foo");
  });

  it("decodes common HTML entities", () => {
    expect(
      extractTitle("<title>Tom &amp; Jerry &lt;3 &#39;Q&quot;</title>"),
    ).toBe("Tom & Jerry <3 'Q\"");
  });

  it("does not double-decode escaped entities", () => {
    expect(extractTitle("<title>&amp;lt;tag&amp;gt;</title>")).toBe(
      "&lt;tag&gt;",
    );
  });

  it("collapses whitespace across multiple lines", () => {
    expect(extractTitle("<title>\n  Foo   Bar\n  Baz\n</title>")).toBe(
      "Foo Bar Baz",
    );
  });

  it("returns null when the title is missing or empty", () => {
    expect(extractTitle("<html><head></head></html>")).toBeNull();
    expect(extractTitle("<title></title>")).toBeNull();
    expect(extractTitle("<title>   </title>")).toBeNull();
  });

  it("caps very long titles at 512 characters", () => {
    const long = "a".repeat(600);
    expect(extractTitle(`<title>${long}</title>`)).toHaveLength(512);
  });
});

describe("extractMetaRobotsContent", () => {
  it("returns robots directives from robots and googlebot meta tags", () => {
    expect(
      extractMetaRobotsContent(
        '<meta name="viewport" content="width=device-width"><meta content="noindex, follow" name="robots">',
      ),
    ).toBe("noindex, follow");

    expect(
      extractMetaRobotsContent(
        '<meta name="googlebot" content="noindex"><meta name="robots" content="index">',
      ),
    ).toBe("noindex");
  });

  it("returns null when no robots meta content exists", () => {
    expect(extractMetaRobotsContent("<html><head></head></html>")).toBeNull();
  });
});
