import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DataForSeoSerpProvider,
  applyGotoResolutions,
  collectGotoUrls,
  hasGotoUrls,
  isGotoUrl,
  ownRankForDomain,
  parseSerpPayload,
} from "../dataforseo";

const GOTO = "https://google.com/goto?url=https%3A%2F%2Fexample.com%2Fseo";
const GOTO_DE = "https://www.google.de/goto?url=https%3A%2F%2Fwww.shop.de%2Fa";
const GOTO_REL = "/goto?url=https%3A%2F%2Fother.org%2Fb";

function gotoPayload() {
  return {
    tasks: [
      {
        id: "task-1",
        tag: "run:42",
        status_code: 20000,
        result: [
          {
            keyword: "seo tool",
            items: [
              {
                type: "organic",
                rank_group: 3,
                url: GOTO,
                domain: "google.com",
                title: "Example",
                links: [{ title: "Sub", url: GOTO_DE }],
              },
              {
                type: "images",
                rank_group: 1,
                items: [{ type: "images_element", url: GOTO_REL }],
              },
              {
                type: "organic",
                rank_group: 5,
                url: "https://plain.com/x",
                domain: "plain.com",
                title: "Plain",
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("isGotoUrl", () => {
  it.each([GOTO, GOTO_DE, GOTO_REL, "https://www.google.co.uk/goto?url=x"])(
    "accepts %s",
    (url) => expect(isGotoUrl(url)).toBe(true),
  );

  it.each([
    "https://www.google.de/travel/hotels/berlin",
    "https://example.com/goto?url=x",
    "https://google.com/search?q=goto",
    "",
  ])("rejects %s", (url) => expect(isGotoUrl(url)).toBe(false));
});

describe("collectGotoUrls / hasGotoUrls", () => {
  it("finds goto urls in organic, links and nested block items, deduped", () => {
    const payload = gotoPayload();
    payload.tasks[0]!.result[0]!.items.push({
      type: "organic",
      rank_group: 9,
      url: GOTO,
      domain: "google.com",
      title: "dup",
    } as never);
    expect(collectGotoUrls(payload).sort()).toEqual(
      [GOTO, GOTO_DE, GOTO_REL].sort(),
    );
    expect(hasGotoUrls(payload)).toBe(true);
  });

  it("ignores non-goto urls and the preserved goto_url sibling", () => {
    const payload = {
      tasks: [
        {
          result: [
            {
              items: [
                { url: "https://www.google.de/travel/hotels/x" },
                { url: "https://example.com/goto?url=x" },
                { url: "https://a.com", goto_url: GOTO },
              ],
            },
          ],
        },
      ],
    };
    expect(collectGotoUrls(payload)).toEqual([]);
    expect(hasGotoUrls(payload)).toBe(false);
  });
});

describe("applyGotoResolutions", () => {
  const resolved = new Map([
    [GOTO, "https://www.example.com/seo"],
    [GOTO_DE, "https://www.shop.de/a"],
    [GOTO_REL, "https://other.org/b"],
  ]);

  it("replaces url and domain, keeps the original in goto_url, leaves the input untouched", () => {
    const input = gotoPayload();
    const before = JSON.stringify(input);
    const { payload, unresolved } = applyGotoResolutions(input, resolved);

    expect(JSON.stringify(input)).toBe(before);
    expect(unresolved).toBe(0);
    expect(collectGotoUrls(payload)).toEqual([]);
    const item = (payload as typeof input).tasks[0]!.result[0]!.items[0]!;
    expect(item).toMatchObject({
      url: "https://www.example.com/seo",
      domain: "www.example.com",
      goto_url: GOTO,
    });
    expect(item.links[0]).toMatchObject({
      url: "https://www.shop.de/a",
      goto_url: GOTO_DE,
    });
  });

  it("counts distinct unresolved goto urls and leaves them as they are", () => {
    const partial = new Map([[GOTO, "https://www.example.com/seo"]]);
    const { payload, unresolved } = applyGotoResolutions(
      gotoPayload(),
      partial,
    );
    expect(unresolved).toBe(2);
    expect(collectGotoUrls(payload).sort()).toEqual([GOTO_DE, GOTO_REL].sort());
  });

  it("makes an own item that read as not ranked findable by domain", () => {
    const input = gotoPayload();
    expect(ownRankForDomain(parseSerpPayload(input).items, "example.com")).toBe(
      null,
    );
    const { payload } = applyGotoResolutions(input, resolved);
    expect(
      ownRankForDomain(parseSerpPayload(payload).items, "example.com"),
    ).toBe(3);
  });
});

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => body,
  } as Response;
}

describe("DataForSeoSerpProvider.resolveGotoUrls", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("POSTs goto_urls, sends relative urls absolute, and keys the map by the original string", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        tasks: [
          {
            status_code: 20000,
            result: [
              { goto: GOTO, url: "https://www.example.com/seo" },
              {
                goto: `https://google.com${GOTO_REL}`,
                url: "https://other.org/b",
              },
              { goto: GOTO_DE.replace("www.google.de", "google.com"), url: "" },
              { goto: "https://google.com/goto?url=y", url: GOTO },
            ],
          },
        ],
      }),
    );

    const map = await new DataForSeoSerpProvider().resolveGotoUrls([
      GOTO,
      GOTO_REL,
      GOTO_DE,
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      "https://api.dataforseo.com/v3/appendix/goto_url_converter",
    );
    expect(JSON.parse(init.body)).toEqual([
      {
        goto_urls: [
          GOTO,
          `https://google.com${GOTO_REL}`,
          GOTO_DE.replace("www.google.de", "google.com"),
        ],
      },
    ]);
    expect(map.get(GOTO)).toBe("https://www.example.com/seo");
    expect(map.get(GOTO_REL)).toBe("https://other.org/b");
    expect(map.has(GOTO_DE)).toBe(false);
  });

  it("sends every goto host as google.com and keys the map by the original string", async () => {
    const de = "https://google.de/goto?url=A%2Bb%3D";
    const wwwDe = "https://www.google.de/goto?url=B";
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        tasks: [
          {
            status_code: 20000,
            result: [
              {
                goto: "https://google.com/goto?url=A%2Bb%3D",
                url: "https://a.example/",
              },
              {
                goto: "https://google.com/goto?url=B",
                url: "https://b.example/",
              },
            ],
          },
        ],
      }),
    );

    const map = await new DataForSeoSerpProvider().resolveGotoUrls([de, wwwDe]);

    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual([
      {
        goto_urls: [
          "https://google.com/goto?url=A%2Bb%3D",
          "https://google.com/goto?url=B",
        ],
      },
    ]);
    expect([...map.entries()]).toEqual([
      [de, "https://a.example/"],
      [wwwDe, "https://b.example/"],
    ]);
  });

  it("does not count a google.de goto echoed with url null as resolved", async () => {
    const de = "https://google.de/goto?url=A";
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        tasks: [{ status_code: 20000, result: [{ goto: de, url: null }] }],
      }),
    );

    const map = await new DataForSeoSerpProvider().resolveGotoUrls([de]);

    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual([
      { goto_urls: ["https://google.com/goto?url=A"] },
    ]);
    expect(map.size).toBe(0);
  });

  it("sends two variants of one token once and fills the map for both", async () => {
    const de = "https://google.de/goto?url=T";
    const rel = "/goto?url=T";
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        tasks: [
          {
            status_code: 20000,
            result: [
              {
                goto: "https://google.com/goto?url=T",
                url: "https://t.example/",
              },
            ],
          },
        ],
      }),
    );

    const map = await new DataForSeoSerpProvider().resolveGotoUrls([de, rel]);

    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual([
      { goto_urls: ["https://google.com/goto?url=T"] },
    ]);
    expect([...map.entries()]).toEqual([
      [de, "https://t.example/"],
      [rel, "https://t.example/"],
    ]);
  });

  it("batches at 100 deduped urls per request", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ tasks: [{ status_code: 20000, result: [] }] }),
    );
    const urls = Array.from({ length: 100 }, (_, i) => `${GOTO}${i}`);

    await new DataForSeoSerpProvider().resolveGotoUrls([
      ...urls,
      ...urls.map((u) => u.replace("https://google.com", "")),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(fetchMock.mock.calls[0]![1].body)[0].goto_urls,
    ).toHaveLength(100);
  });

  it("batches at 100 urls per request", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ tasks: [{ status_code: 20000, result: [] }] }),
    );
    const urls = Array.from({ length: 101 }, (_, i) => `${GOTO}${i}`);

    await new DataForSeoSerpProvider().resolveGotoUrls(urls);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(fetchMock.mock.calls[0]![1].body)[0].goto_urls,
    ).toHaveLength(100);
    expect(
      JSON.parse(fetchMock.mock.calls[1]![1].body)[0].goto_urls,
    ).toHaveLength(1);
  });

  it("throws when a task status_code is not 20000", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        tasks: [{ status_code: 40501, status_message: "bad", result: null }],
      }),
    );
    await expect(
      new DataForSeoSerpProvider().resolveGotoUrls([GOTO]),
    ).rejects.toThrow(/40501/);
  });
});
