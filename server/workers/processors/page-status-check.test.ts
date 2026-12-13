import { beforeEach, describe, it, expect, vi } from "vitest";

import { processPageStatusCheck } from "./page-status-check";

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

  it.each([
    ["without a Location", {}],
    ["to a target that may not be fetched", { location: "http://127.0.0.1/" }],
  ])(
    "clears stored signals when the URL answers a redirect %s",
    async (_case, headers: Record<string, string>) => {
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
            return new Response(null, { status: 301, headers });
          }
          if (url === "https://50mm-freunde.de/robots.txt") {
            return new Response("User-agent: *\nAllow: /", { status: 200 });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: 191 } });

      // The chain ends after one hop, but the URL still has no document of
      // its own: what an earlier check stored here must go.
      expect(mocks.updatePageAfterStatusCheck).toHaveBeenCalledWith(
        191,
        expect.objectContaining({
          statusCode: 301,
          title: null,
          canonicalUrl: null,
          metaRobots: null,
        }),
      );
    },
  );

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

    // The target's document is the target's: its title is not this URL's,
    // and whatever an earlier check stored here is cleared.
    expect(mocks.updatePageAfterStatusCheck).toHaveBeenCalledWith(
      191,
      expect.objectContaining({
        statusCode: 301,
        title: null,
        wordCount: null,
        h1Texts: null,
        contentHash: null,
      }),
    );
    expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 301,
        title: null,
        wordCount: null,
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

    it("stores several X-Robots-Tag values joined, on the page and the event", async () => {
      const headers = new Headers({ "content-type": "text/html" });
      headers.append("x-robots-tag", "noindex");
      headers.append("x-robots-tag", "googlebot: nofollow");
      const { update: both } = await check(
        () => new Response("<html></html>", { status: 200, headers }),
      );

      expect(both).toMatchObject({
        xRobotsTag: "noindex, googlebot: nofollow",
      });
      expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
        expect.objectContaining({ xRobotsTag: "noindex, googlebot: nofollow" }),
      );
    });

    describe.each([
      ["a 503", () => new Response("down", { status: 503 })],
      [
        "a timeout",
        () => {
          throw new Error("robots.txt timed out");
        },
      ],
    ])("when robots.txt answers with %s", (_name, robots) => {
      it("leaves the stored robots_blocked alone", async () => {
        mocks.loadPageForStatusCheck.mockResolvedValueOnce({
          id: 191,
          projectId: 50,
          url,
          renderingMode: "static",
          robotsBlocked: true,
        });
        vi.stubGlobal(
          "fetch",
          vi.fn(async (input: RequestInfo | URL) =>
            input.toString() === url ? html("<title>Preise</title>") : robots(),
          ),
        );

        await processPageStatusCheck({ data: { pageId: 191 } });

        const update = mocks.updatePageAfterStatusCheck.mock
          .calls[0]?.[1] as Record<string, unknown>;
        expect(update).toMatchObject({ statusCode: 200, title: "Preise" });
        expect(update).not.toHaveProperty("robotsBlocked");
        expect(mocks.recordPageStatusEvent).toHaveBeenCalledWith(
          expect.objectContaining({ robotsBlocked: null }),
        );
      });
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
