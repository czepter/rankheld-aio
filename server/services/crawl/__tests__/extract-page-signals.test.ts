import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { extractPageSignals } from "../extract-page-signals";

const PAGE = "https://example.test/dir/page";

function read(
  body: string | Buffer,
  {
    headers = {},
    finalUrl = PAGE,
    truncated = false,
    siteHosts = ["example.test", "www.example.test"],
  }: {
    headers?: Record<string, string>;
    finalUrl?: string;
    truncated?: boolean;
    siteHosts?: string[];
  } = {},
) {
  return extractPageSignals({
    body,
    headers: new Headers(headers),
    finalUrl,
    truncated,
    siteHosts,
  });
}

const page = (body: string, head = "") =>
  `<!DOCTYPE html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

describe("title and description", () => {
  it("takes the first HTML title, not one inside inline SVG", () => {
    const html = page(
      "<svg><title>Icon</title></svg>",
      "<title>\n  Preise   &amp; Pakete </title><title>Second</title>",
    );
    expect(read(html).title).toBe("Preise & Pakete");
    expect(read(page("<svg><title>Icon</title></svg>")).title).toBeNull();
  });

  it("repairs broken markup and finds a title in the body", () => {
    const signals = read("<body><div><p>open<title>Late title</title><p>more");
    expect(signals.title).toBe("Late title");
    // "open Late title more": a stray title in the body is body text.
    expect(signals.wordCount).toBe(4);
  });

  it("reads a document without <body>", () => {
    const signals = read("<title>T</title><h1>Head</h1><p>Two words</p>");
    expect(signals).toMatchObject({ title: "T", h1Count: 1, wordCount: 3 });
  });

  it("gives null for an empty title and cuts a long one at 512", () => {
    expect(read(page("", "<title>   </title>")).title).toBeNull();
    expect(
      read(page("", `<title>${"a".repeat(600)}</title>`)).title,
    ).toHaveLength(512);
  });

  it("never splits a surrogate pair when cutting", () => {
    const html = page("", `<title>${"a".repeat(511)}😀</title>`);
    expect(read(html).title).toBe("a".repeat(511));
  });

  it("takes the first description that has content", () => {
    const html = page(
      "",
      `<meta name="description" content="">
       <meta name="Description" content="  Our   prices ">
       <meta name="description" content="later">`,
    );
    expect(read(html).metaDescription).toBe("Our prices");
    expect(
      read(page("", `<meta name="description" content="${"d".repeat(2000)}">`))
        .metaDescription,
    ).toHaveLength(1024);
  });
});

describe("headings", () => {
  it("counts only H1 elements with text, an image's alt being text", () => {
    const signals = read(
      page(
        `<h1>First</h1><h2>x</h2><h1>  </h1><h3>y</h3><h1><img alt="Logo"></h1>`,
      ),
    );
    expect(signals).toMatchObject({
      h1Count: 2,
      h1Texts: ["First", "Logo"],
      headingSequence: "12131",
    });
  });

  it("keeps five texts of 512 characters and counts them all", () => {
    const signals = read(page(`<h1>${"h".repeat(600)}</h1>`.repeat(8)));
    expect(signals.h1Count).toBe(8);
    expect(signals.h1Texts).toHaveLength(5);
    expect(signals.h1Texts[0]).toHaveLength(512);
  });

  it("cuts the heading sequence at 500", () => {
    expect(read(page("<h2>x</h2>".repeat(600))).headingSequence).toHaveLength(
      500,
    );
  });
});

describe("words and content hash", () => {
  it("counts only visible text", () => {
    const signals = read(
      page(`<p>one two</p><script>var no = 1;</script><style>.no{}</style>
        <noscript>no</noscript><template><p>no</p></template>
        <svg><text>no</text></svg><iframe>no</iframe><div hidden>no</div>`),
    );
    expect(signals.wordCount).toBe(2);
  });

  it("separates block elements and joins inline ones", () => {
    expect(read(page("<p>a</p><p>b</p><li>c</li>")).wordCount).toBe(3);
    expect(read(page("<span>uni</span><b>corn</b>")).wordCount).toBe(1);
  });

  // 私 は 東京 に 住ん で い ます, as ICU's dictionary segments it.
  it("counts Japanese without spaces", () => {
    const html = `<html lang="ja"><body><p>私は東京に住んでいます。</p></body></html>`;
    expect(read(html).wordCount).toBe(8);
  });

  // ฉัน กิน ข้าว: "I eat rice".
  it("counts Thai without spaces", () => {
    const html = `<html lang="th"><body><p>ฉันกินข้าว</p></body></html>`;
    expect(read(html).wordCount).toBe(3);
  });

  it("survives a language tag the segmenter refuses", () => {
    expect(
      read(`<html lang="@@"><body>two words</body></html>`).wordCount,
    ).toBe(2);
  });

  it("counts long text the same in pieces", () => {
    expect(read(page("alpha beta ".repeat(3000))).wordCount).toBe(6000);
  });

  // Plain words are counted without the segmenter; the result must not differ.
  it.each(["en", "de", "fi", "th", "ja"])(
    "counts mixed text as the segmenter does (%s)",
    (lang) => {
      const text =
        "Straße naïve word. word, word: word? don't e-mail U.S.A. a:b a_b " +
        "3.5 £5 C++ x² × ÷ (note) “quoted” wait?! - ... Ελληνικά слово " +
        "日本語の文章 ฉันกินข้าว 한국어 oné ́two end";
      const segments = new Intl.Segmenter(lang, { granularity: "word" });
      const expected = [...segments.segment(text)].filter((s) => s.isWordLike);

      const html = `<html lang="${lang}"><body><p>${text}</p></body></html>`;
      expect(read(html).wordCount).toBe(expected.length);
    },
  );

  it("gives the same hash for another casing and spacing", () => {
    const a = read(page("<p>Hello   World</p>\n\n<p>Again</p>"));
    const b = read(page("<p>hello world</p><p>AGAIN</p>"));
    const c = read(page("<p>hello world</p><p>other</p>"));
    expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBe(c.contentHash);
  });

  it("has no hash without words", () => {
    expect(read(page("<p> — </p>"))).toMatchObject({
      wordCount: 0,
      contentHash: null,
    });
  });
});

describe("images", () => {
  it("counts a missing alt attribute, not an empty one", () => {
    const signals = read(
      page(`<img src="a"><img src="b" alt=""><img src="c" alt="x">`),
    );
    expect(signals).toMatchObject({ imageCount: 3, imagesMissingAlt: 1 });
  });
});

describe("canonical", () => {
  it("reads the head only and counts every one there", () => {
    const signals = read(
      page(
        `<link rel="canonical" href="/in-body">`,
        `<link rel="canonical" href="/first"><link rel="Canonical x" href="/second">`,
      ),
    );
    expect(signals).toMatchObject({
      canonicalHtml: "https://example.test/first",
      canonicalHtmlCount: 2,
    });
  });

  it("ignores a canonical that sits in the body", () => {
    expect(
      read(page(`<p>x</p><link rel="canonical" href="/in-body">`)),
    ).toMatchObject({ canonicalHtml: null, canonicalHtmlCount: 0 });
  });

  it("resolves against <base> and refuses other schemes", () => {
    const based = page(
      "",
      `<base href="/shop/"><link rel="canonical" href="item">`,
    );
    expect(read(based).canonicalHtml).toBe("https://example.test/shop/item");
    expect(
      read(page("", `<link rel="canonical" href="ftp://x/">`)).canonicalHtml,
    ).toBeNull();
  });

  it.each([
    [`<https://example.test/a>; rel="canonical"`, "https://example.test/a"],
    [`</b>; rel=canonical`, "https://example.test/b"],
    [
      `<https://cdn.test/x,y.css>; rel=preload; as=style, </c>; type="text/html"; rel="alternate canonical"`,
      "https://example.test/c",
    ],
    [`</d>; rel="preload"`, null],
  ])("reads the Link header %s", (link, expected) => {
    expect(read(page(""), { headers: { link } }).canonicalHeader).toBe(
      expected,
    );
  });
});

describe("robots directives", () => {
  it("joins robots and googlebot, lowercased and without duplicates", () => {
    const html = page(
      "",
      `<meta name="robots" content="NOINDEX, follow">
       <meta name="googlebot" content="noindex,nosnippet">`,
    );
    expect(read(html)).toMatchObject({
      metaRobots: "noindex, follow, nosnippet",
      noindex: true,
    });
  });

  it("treats none as noindex", () => {
    expect(read(page("", `<meta name="robots" content="none">`)).noindex).toBe(
      true,
    );
  });

  it.each([
    ["noindex", true],
    ["googlebot: noindex", true],
    ["googlebot: nofollow, none", true],
    ["otherbot: noindex", false],
    ["otherbot: nofollow, noindex", false],
    ["otherbot: nofollow, googlebot: noindex", true],
    ["max-snippet:-1, noindex", true],
    ["unavailable_after: 2027-01-01", false],
  ])("reads X-Robots-Tag %j as noindex %s", (value, noindex) => {
    const signals = read(page(""), { headers: { "x-robots-tag": value } });
    expect(signals).toMatchObject({ xRobotsTag: value, noindex });
  });

  it("does not let one header's agent prefix cover the next header", () => {
    const signals = extractPageSignals({
      body: "",
      headers: new Headers({ "x-robots-tag": "otherbot: nofollow, noindex" }),
      robotsTags: ["otherbot: nofollow", "noindex"],
      finalUrl: PAGE,
      truncated: false,
      siteHosts: [],
    });
    expect(signals.noindex).toBe(true);
  });

  it("stores at most 512 characters of the header", () => {
    expect(
      read(page(""), { headers: { "x-robots-tag": "a".repeat(900) } })
        .xRobotsTag,
    ).toHaveLength(512);
  });
});

describe("links", () => {
  const body = `<a href="item?x=1#part">One</a>
    <a href="/root" rel="NOFOLLOW sponsored noopener"><img alt="Pic"></a>
    <a href="https://WWW.example.test/w">${"long ".repeat(100)}</a>
    <a href="https://other.test/" rel="ugc">Out</a>
    <a href="javascript:void(0)">j</a><a href="mailto:a@b.c">m</a>
    <a href="tel:1">t</a><a href="data:text/plain,x">d</a><a href="#top">f</a>
    <a href="ftp://example.test/">ftp</a><a name="no-href">n</a>`;

  it("resolves against the final URL and classifies each link", () => {
    const signals = read(page(body));
    expect(signals.links.map((l) => l.target)).toEqual([
      "https://example.test/dir/item?x=1",
      "https://example.test/root",
      "https://www.example.test/w",
      "https://other.test/",
    ]);
    expect(signals.links[1]).toEqual({
      target: "https://example.test/root",
      anchor: "Pic",
      rel: ["nofollow", "sponsored"],
      internal: true,
    });
    expect(signals.links[2]!.anchor).toHaveLength(200);
    expect(signals).toMatchObject({
      internalLinkCount: 3,
      externalLinkCount: 1,
      linksTruncated: false,
    });
  });

  it("resolves against the first usable <base href>", () => {
    const html = page(
      `<a href="item">x</a>`,
      `<base href="javascript:1"><base href="/shop/"><base href="/no/">`,
    );
    expect(read(html).links[0]!.target).toBe("https://example.test/shop/item");
  });

  it("returns 5,000 links and counts them all", () => {
    const signals = read(page(`<a href="/x">x</a>`.repeat(6000)));
    expect(signals.links).toHaveLength(5000);
    expect(signals.linksTruncated).toBe(true);
    expect(signals.internalLinkCount).toBe(6000);
  });
});

describe("decoding", () => {
  const latin1 = (head: string) =>
    Buffer.from(page("", `${head}<title>Müller</title>`), "latin1");

  it("follows the header charset first", () => {
    const signals = read(latin1(`<meta charset="utf-8">`), {
      headers: { "content-type": "text/html; charset=ISO-8859-1" },
    });
    expect(signals.title).toBe("Müller");
  });

  it("follows <meta charset> without one", () => {
    expect(read(latin1(`<meta charset="windows-1252">`)).title).toBe("Müller");
  });

  it("follows a byte-order mark over <meta charset>", () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(
        page("", `<meta charset="windows-1252"><title>Müller</title>`),
      ),
    ]);
    expect(read(bytes).title).toBe("Müller");
  });

  it("falls back to UTF-8, also for a charset nobody knows", () => {
    const bytes = Buffer.from(page("", "<title>Müller</title>"));
    expect(read(bytes).title).toBe("Müller");
    expect(
      read(bytes, { headers: { "content-type": "text/html; charset=nope" } })
        .title,
    ).toBe("Müller");
  });
});

describe("hostile and cut documents", () => {
  it("passes the truncated flag through", () => {
    expect(read("<p>half a docum", { truncated: true }).truncated).toBe(true);
  });

  it.each([
    ["blocks", "<div>"],
    ["headings", "<h1><div>"],
  ])("gives up on absurdly nested %s instead of stalling", (_, unit) => {
    const started = performance.now();
    const signals = read(unit.repeat(Math.ceil(1_048_576 / unit.length)));
    expect(signals).toMatchObject({ parseFailed: true, title: null });
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  it.each([
    ["one repeated attribute", `<div ${"a ".repeat(100_000)}>`],
    [
      "100,000 attribute names",
      `<div ${Array.from({ length: 100_000 }, (_, i) => `a${i}`).join(" ")}>`,
    ],
    ["unclosed formatting tags", "<b><i>x</p>".repeat(20_000)],
    ["unclosed tables", "<table><tr><td><a href=/x>".repeat(100)],
  ])("does not stall on %s", (_, html) => {
    const started = performance.now();
    read(html);
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  // Just under the depth limit, where nothing bails out.
  it.each([
    ["H1 elements", "<h1><div>"],
    ["links", "<a href=/x><object>"],
  ])("reads deeply nested %s without re-reading them", (_, unit) => {
    const html = `<body>${unit.repeat(490)}${"<img alt=xxxxxxxx>".repeat(50_000)}`;
    const started = performance.now();
    expect(read(html).parseFailed).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  it("reads a 1 MiB document within the crawler's budget", () => {
    const row = `<div class="card"><h3>Product name</h3><p>A short description
      with a handful of ordinary words in it.</p><a href="/p/1">More</a>
      <img src="/i.jpg" alt="x"></div>\n`;
    const html = page(
      row.repeat(Math.ceil(1_048_576 / row.length)),
      "<title>Big</title>",
    ).slice(0, 1_048_576);
    // The first run pays for compiling the parser.
    read(html);

    // This thread's CPU time is what the event loop loses. Wall-clock time
    // would measure whatever else the test run is doing.
    // `threadCpuUsage` came after the oldest Node 22 the project allows.
    const cpu = (since?: NodeJS.CpuUsage) =>
      (process.threadCpuUsage ?? process.cpuUsage).call(process, since);
    const times = [1, 2, 3, 4, 5].map(() => {
      const before = cpu();
      read(Buffer.from(html));
      const used = cpu(before);
      return (used.user + used.system) / 1000;
    });
    // About 60 ms on a developer machine, 150 to 170 ms on a shared CI runner.
    expect(Math.min(...times)).toBeLessThan(300);
  });
});

describe("one HTML reader", () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.name === "__tests__") return [];
      if (entry.isDirectory()) return sources(path);
      return /\.ts$/.test(path) && !/\.(test|itest)\.ts$/.test(path)
        ? [path]
        : [];
    });
  const root = join(__dirname, "../../..");
  const files = sources(root).map((path) => ({
    path: relative(root, path),
    text: readFileSync(path, "utf8"),
  }));

  it("is the only module that imports an HTML parser", () => {
    const importers = files
      .filter(({ text }) =>
        /from\s+["'](?:parse5|htmlparser2|cheerio|jsdom|linkedom|node-html-parser)["']/.test(
          text,
        ),
      )
      .map(({ path }) => path);
    expect(importers).toEqual(["services/crawl/extract-page-signals.ts"]);
  });

  it("replaced the regex readers everywhere", () => {
    const left = files.filter(({ text }) =>
      /\b(extractTitle|extractCanonicalHref|extractMetaRobotsContent)\b/.test(
        text,
      ),
    );
    expect(left.map(({ path }) => path)).toEqual([]);
  });
});

describe("structured data", () => {
  const script = (json: string, type = "application/ld+json") =>
    `<script type="${type}">${json}</script>`;

  const none = { blocks: 0, parseErrors: 0, types: [], features: [] };

  it("is evaluated with no blocks for a page without JSON-LD, other scripts included", () => {
    expect(read(page("<script>var a = 1</script>")).structuredData).toEqual(
      none,
    );
    expect(
      read(page("", script("{}", "application/json"))).structuredData,
    ).toEqual(none);
  });

  it("judges every JSON-LD script, whatever the case or parameters", () => {
    const html = page(
      "",
      script(
        '{"@type":"BreadcrumbList","itemListElement":[]}',
        "Application/LD+JSON; charset=utf-8",
      ) + script("{ broken"),
    );
    const data = read(html).structuredData;
    expect(data).toMatchObject({ blocks: 2, parseErrors: 1 });
    expect(data?.features[0]).toMatchObject({
      feature: "breadcrumb",
      errors: ["missing:itemListElement"],
    });
  });

  it("reads JSON-LD in the body and with html entities left alone", () => {
    const html = page(
      script('{"@type":"Product","name":"A &amp; B","offers":{"price":1}}'),
    );
    expect(read(html).structuredData?.types).toEqual(["Product"]);
  });
});

describe("detail collector", () => {
  const html = page(
    '<nav><a href="/menu">Menü</a></nav><main><h1>Titel</h1><p>Ein Absatz mit <a href="/x">Link</a>.</p></main>',
  );

  function withDetail(
    body: string,
    detail: NonNullable<Parameters<typeof extractPageSignals>[0]["detail"]>,
  ) {
    return extractPageSignals({
      body,
      headers: new Headers(),
      finalUrl: PAGE,
      truncated: false,
      siteHosts: ["example.test"],
      detail,
    });
  }

  it("leaves the signals byte-identical to a run without a collector", () => {
    const plain = read(html);
    const detailed = withDetail(html, { onElement() {}, finish() {} });
    expect(JSON.stringify(detailed)).toBe(JSON.stringify(plain));
  });

  it("reports content and frame elements and then finishes with the view", () => {
    const seen: [string, boolean][] = [];
    let view:
      | Parameters<
          NonNullable<
            Parameters<typeof extractPageSignals>[0]["detail"]
          >["finish"]
        >[0]
      | null = null;
    const signals = withDetail(html, {
      onElement: (element, inContent) =>
        seen.push([element.tagName, inContent]),
      finish: (v) => {
        view = v;
      },
    });
    expect(seen).toContainEqual(["nav", false]);
    expect(seen).toContainEqual(["h1", true]);
    expect(view!.mainText).toBe("Titel Ein Absatz mit Link.");
    expect(view!.signals).toBe(signals);
    expect(view!.base).toBe(PAGE);
    expect(view!.resolve("/x")?.internal).toBe(true);
    expect(view!.elements.some((e) => e.tagName === "iframe")).toBe(false);
  });

  it("finishes with an empty main text when there is no body content", () => {
    let text: string | null = null;
    withDetail("", { onElement() {}, finish: (v) => (text = v.mainText) });
    expect(text).toBe("");
  });

  it("turns a throwing collector into a failed parse", () => {
    const signals = withDetail(html, {
      onElement() {},
      finish() {
        throw new Error("boom");
      },
    });
    expect(signals.parseFailed).toBe(true);
  });
});
