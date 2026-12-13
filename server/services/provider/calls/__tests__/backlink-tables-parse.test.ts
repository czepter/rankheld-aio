import { describe, expect, it } from "vitest";

import {
  parseBacklinkDomains,
  parseBacklinkLinks,
  parseBacklinkPages,
  parseProviderTime,
} from "../backlink-tables-parse";
import { clampText, trimTablePayload } from "../backlink-tables-trim";

import { safeExternalHref } from "~~/shared/utils/foreign-content";

function answer(items: unknown[], extra: Record<string, unknown> = {}) {
  return {
    status_code: 20000,
    cost: 0.05,
    tasks: [
      {
        id: "t",
        status_code: 20000,
        cost: 0.05,
        result: [{ target: "example.com", total_count: 7, items, ...extra }],
      },
    ],
  };
}

describe("parseBacklinkLinks", () => {
  it("reads a link and keeps null apart from 0 and false", () => {
    const parsed = parseBacklinkLinks(
      answer(
        [
          {
            domain_from: "Blog.Example.org",
            url_from: "https://blog.example.org/p",
            url_to: "https://example.com/",
            anchor: "a",
            dofollow: false,
            is_new: false,
            backlink_spam_score: 0,
            rank: 0,
            first_seen: "2025-01-02 03:04:05 +00:00",
          },
          {},
        ],
        { search_after_token: "tok" },
      ),
    );
    expect(parsed.found).toBe(true);
    expect(parsed.total).toBe(7);
    expect(parsed.nextToken).toBe("tok");
    const [row, empty] = parsed.rows;
    expect(row).toMatchObject({
      sourceDomainKey: "blog.example.org",
      nofollow: true,
      isNew: false,
      isLost: null,
      spamScore: 0,
      linkRank: 0,
      linkAuthority: null,
      firstSeen: "2025-01-02T03:04:05.000Z",
    });
    expect(empty).toMatchObject({
      sourceUrl: null,
      nofollow: null,
      isNew: null,
      spamScore: null,
      firstSeen: null,
      rel: [],
    });
  });

  it("falls back to the attributes for the follow state and cleans foreign text", () => {
    const [row] = parseBacklinkLinks(
      answer([
        {
          attributes: ["nofollow", "ugc", "ugc"],
          anchor: "x‮y\u0000",
          page_from_title: "<b>t</b>\n",
        },
      ]),
    ).rows;
    expect(row!.nofollow).toBe(true);
    expect(row!.rel).toEqual(["nofollow", "ugc"]);
    expect(row!.anchor).toBe("xy");
    expect(row!.sourceTitle).toBe("<b>t</b>");
  });

  it("reads 40102 (no result) as found: false", () => {
    expect(
      parseBacklinkLinks({ tasks: [{ status_code: 40102, result: null }] }),
    ).toMatchObject({ found: false, rows: [], total: 0 });
  });
});

describe("parseBacklinkDomains and pages", () => {
  it("reads a domain row", () => {
    const [row] = parseBacklinkDomains(
      answer([
        {
          domain: "Müller.de",
          backlinks: 14,
          referring_pages: 3,
          rank: 40,
          backlinks_spam_score: 0,
          broken_backlinks: 0,
        },
      ]),
    ).rows;
    expect(row).toMatchObject({
      domainKey: "xn--mller-kva.de",
      backlinks: 14,
      spamScore: 0,
      brokenBacklinks: 0,
      brokenPages: null,
    });
  });

  it("reads a page row with its status", () => {
    const [row] = parseBacklinkPages(
      answer([
        {
          page: "https://example.com/gone",
          status_code: 404,
          page_summary: { backlinks: 12, referring_domains: 5, rank: 0 },
        },
      ]),
    ).rows;
    expect(row).toMatchObject({
      url: "https://example.com/gone",
      providerStatus: 404,
      backlinks: 12,
      referringDomains: 5,
      rank: 0,
      brokenBacklinks: null,
    });
  });
});

describe("parseProviderTime", () => {
  it("reads the provider's time format as UTC and rejects other text", () => {
    expect(parseProviderTime("2021-10-16 16:46:16 +00:00")).toBe(
      "2021-10-16T16:46:16.000Z",
    );
    expect(parseProviderTime("2021-10-16 18:46:16 +02:00")).toBe(
      "2021-10-16T16:46:16.000Z",
    );
    expect(parseProviderTime("yesterday")).toBeNull();
    expect(parseProviderTime(5)).toBeNull();
  });
});

describe("trimTablePayload", () => {
  const long = (n: number, ch = "a") => ch.repeat(n);

  function bigBlock(rows: number) {
    return answer(
      Array.from({ length: rows }, (_, i) => ({
        type: "backlink",
        domain_from: `d${i}.example.org`,
        url_from: `https://d${i}.example.org/${long(2100)}`,
        url_to: `https://example.com/${long(2000)}`,
        anchor: long(1000, "é"),
        page_from_title: long(400),
        dofollow: true,
        is_lost: false,
        rank: 10,
        first_seen: "2025-01-02 03:04:05 +00:00",
        text_pre: long(6000),
        text_post: long(6000),
        semantic_location: "article",
        ranked_keywords_info: { page_from_keywords_count_top_3: 3 },
      })),
      { search_after_token: "next" },
    );
  }

  it("brings a block above the cache limit far below it and keeps what a row needs", () => {
    const raw = bigBlock(500);
    expect(Buffer.byteLength(JSON.stringify(raw))).toBeGreaterThan(
      5 * 1024 * 1024,
    );
    const trimmed = trimTablePayload(raw, "links");
    const size = Buffer.byteLength(JSON.stringify(trimmed));
    expect(size).toBeLessThan(5 * 1024 * 1024);
    const parsed = parseBacklinkLinks(trimmed);
    expect(parsed.rows).toHaveLength(500);
    expect(parsed.total).toBe(7);
    expect(parsed.nextToken).toBe("next");
    expect(parsed.rows[0]!.sourceDomain).toBe("d0.example.org");
    // Cut to 2,048 bytes, the mark included.
    expect(Buffer.byteLength(parsed.rows[0]!.sourceUrl!)).toBe(2048);
    expect(JSON.stringify(trimmed)).not.toContain("text_pre");
  });

  it("makes a block of 1,000 links with the longest allowed texts fit the cache", () => {
    const trimmed = trimTablePayload(bigBlock(1000), "links");
    expect(Buffer.byteLength(JSON.stringify(trimmed))).toBeLessThan(
      5 * 1024 * 1024,
    );
  });

  it("makes the answer safe for jsonb: no NUL, no lone surrogate", () => {
    const trimmed = trimTablePayload(
      answer([{ url_from: "https://x.test/\u0000\uD800", anchor: "a\uDC00" }]),
      "links",
    );
    const text = JSON.stringify(trimmed);
    expect(text).not.toContain("\\u0000");
    expect(() => JSON.parse(text)).not.toThrow();
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text)).toBe(false);
  });

  it("cuts by bytes without splitting a character, and keeps whole tokens only", () => {
    expect(clampText("ééé", 5)).toBe("éé");
    const cut = trimTablePayload(
      answer([], { search_after_token: long(5000) }),
      "links",
    ) as { tasks: { result: Record<string, unknown>[] }[] };
    expect(cut.tasks[0]!.result[0]).not.toHaveProperty("search_after_token");
  });

  it("marks an address that did not fit, so that it is never a link", () => {
    const url = `https://example.org/${long(3000)}`;
    const links = parseBacklinkLinks(
      trimTablePayload(
        answer([{ url_from: url, url_to: "https://example.com/" }]),
        "links",
      ),
    ).rows[0]!;
    expect(links.sourceUrlCut).toBe(true);
    expect(links.sourceUrl!.endsWith("…")).toBe(true);
    expect(links.targetUrlCut).toBe(false);
    expect(safeExternalHref(links.sourceUrl)).toBeNull();
    const page = parseBacklinkPages(
      trimTablePayload(answer([{ page: url }]), "pages"),
    ).rows[0]!;
    expect(page.urlCut).toBe(true);
    expect(safeExternalHref(page.url)).toBeNull();
  });

  it("trims domains and pages to the fields a row reads", () => {
    const pages = trimTablePayload(
      answer([
        {
          page: "https://example.com/x",
          status_code: 404,
          junk: long(100),
          page_summary: { backlinks: 3, extra: long(50) },
        },
      ]),
      "pages",
    );
    expect(JSON.stringify(pages)).not.toContain("junk");
    expect(JSON.stringify(pages)).not.toContain("extra");
    expect(parseBacklinkPages(pages).rows[0]).toMatchObject({
      providerStatus: 404,
      backlinks: 3,
    });
  });
});
