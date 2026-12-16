import { parse } from "parse5";
import { describe, expect, it } from "vitest";

import { extractPageSignals } from "../extract-page-signals";
import type { Element } from "../html-tree";
import {
  EXTRACTION_VERSION,
  extractMainContent,
  normaliseForHash,
} from "../main-content";

function read(html: string) {
  return extractPageSignals({
    body: html,
    headers: new Headers(),
    finalUrl: "https://example.test/blog/post",
    truncated: false,
    siteHosts: ["example.test"],
  });
}

const PROSE = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `Satz${i} über Heizungen und Wärme.`,
  ).join(" ");

const NAV = (items: string[]) =>
  `<nav class="main-nav"><ul>${items
    .map((i) => `<li><a href="/${i.toLowerCase()}">${i}</a></li>`)
    .join("")}</ul></nav>`;

function blogPost({
  nav = ["Start", "Blog", "Kontakt"],
  article = PROSE(60),
  year = 2026,
}: { nav?: string[]; article?: string; year?: number } = {}) {
  return `<!DOCTYPE html><html lang="de"><head><title>Post</title></head><body>
    <div id="cookie-banner" class="cookie-consent">Wir verwenden Cookies. <a href="/datenschutz">Mehr</a> <button>OK</button></div>
    <header class="site-header"><a href="/">Logo</a>${NAV(nav)}</header>
    <div class="layout">
      <main>
        <article>
          <h1>Heizen im Altbau</h1>
          <p>${article}</p>
          <p>Mehr dazu im <a href="/blog/waermepumpe">Wärmepumpen-Ratgeber</a> und
             <a href="/blog/daemmung">bei der Dämmung</a>, außerdem
             <a href="https://other.test/x">extern</a>.</p>
        </article>
        <section class="related-posts"><h2>Das könnte dich auch interessieren</h2>
          <ul><li><a href="/blog/a">Artikel A</a></li><li><a href="/blog/b">Artikel B</a></li></ul></section>
      </main>
      <aside class="sidebar"><h3>Kategorien</h3>
        <ul><li><a href="/k/1">Eins</a></li><li><a href="/k/2">Zwei</a></li></ul></aside>
    </div>
    <footer class="site-footer"><a href="/impressum">Impressum</a> © ${year} Beispiel GmbH</footer>
  </body></html>`;
}

describe("main content", () => {
  it("counts only the article, not the frame", () => {
    const signals = read(blogPost());
    // 60 sentences of 5 words, plus the heading and the link paragraph.
    expect(signals.mainWordCount).toBeGreaterThan(300);
    expect(signals.mainWordCount).toBeLessThan(330);
    expect(signals.wordCount).toBeGreaterThan(signals.mainWordCount);
    expect(signals.extractionVersion).toBe(EXTRACTION_VERSION);
    // Two internal links in the article; the related list is a widget.
    expect(signals.mainInternalLinkCount).toBe(2);
    // The old counters keep reading the whole page.
    expect(signals.internalLinkCount).toBeGreaterThan(6);
  });

  it("changes the frame hash, not the content hash, when only the nav changes", () => {
    const before = read(blogPost());
    const after = read(blogPost({ nav: ["Start", "Blog", "Kontakt", "Shop"] }));
    expect(after.mainContentHash).toBe(before.mainContentHash);
    expect(after.mainWordCount).toBe(before.mainWordCount);
    expect(after.mainInternalLinkCount).toBe(before.mainInternalLinkCount);
    expect(after.frameHash).not.toBe(before.frameHash);
    expect(after.frameInternalLinkCount).toBe(
      before.frameInternalLinkCount + 1,
    );
  });

  it("changes the content hash, not the frame hash, when the article changes", () => {
    const before = read(blogPost());
    const after = read(blogPost({ article: PROSE(60) + " Neuer Absatz." }));
    expect(after.mainContentHash).not.toBe(before.mainContentHash);
    expect(after.frameHash).toBe(before.frameHash);
  });

  it("ignores a copyright year and relative times", () => {
    const before = read(blogPost({ year: 2025 }));
    const after = read(blogPost({ year: 2026 }));
    expect(after.frameHash).toBe(before.frameHash);
    expect(normaliseForHash("Vor 3 Minuten · 12.03.2026 · 14:05 Uhr")).toBe(
      normaliseForHash("vor 9 Stunden · 01.01.2027 · 09:00 Uhr"),
    );
  });

  it("does not hash a widget into the frame", () => {
    const withBanner = read(blogPost());
    const other = read(
      blogPost().replace("Wir verwenden Cookies.", "Cookies sind aktiv."),
    );
    expect(other.frameHash).toBe(withBanner.frameHash);
  });

  it("falls back to link density on a page without semantic markup", () => {
    const html = `<html lang="de"><body>
      <div class="top"><a href="/">Start</a> <a href="/blog">Blog</a> <a href="/kontakt">Kontakt</a></div>
      <div>
        <p>${PROSE(40)}</p>
        <p>Siehe auch <a href="/blog/waermepumpe">den Ratgeber</a> zu diesem Thema und mehr Text darum herum.</p>
      </div>
      <div><ul><li><a href="/x">Link X</a></li><li><a href="/y">Link Y</a></li></ul></div>
    </body></html>`;
    const signals = read(html);
    expect(signals.mainWordCount).toBeGreaterThan(200);
    expect(signals.mainWordCount).toBeLessThan(230);
    expect(signals.mainInternalLinkCount).toBe(1);
    expect(signals.frameInternalLinkCount).toBe(5);
    expect(signals.frameHash).not.toBeNull();
  });

  it("keeps prose inside a block whose class only starts like a frame word", () => {
    const guide = `<div class="navigation-guide-article"><p>${PROSE(30)}</p></div>`;
    const html = `<html><body><main><article><h1>Titel</h1>${guide}</article></main></body></html>`;
    const signals = read(html);
    expect(signals.mainWordCount).toBeGreaterThan(149);
  });

  it("strips a short block that carries a whole frame word", () => {
    const html = `<html><body><main><article><p>${PROSE(30)}</p>
      <div class="share-buttons">Teilen auf <a href="/s">Netzwerk</a></div></article></main></body></html>`;
    const withWidget = read(html);
    const without = read(
      html.replace(/<div class="share-buttons">.*?<\/div>/s, ""),
    );
    expect(withWidget.mainWordCount).toBe(without.mainWordCount);
  });

  it("keeps a long block with a frame word that is mostly prose", () => {
    const html = `<html><body><main><article>
      <div class="related-story"><p>${PROSE(30)}</p></div></article></main></body></html>`;
    expect(read(html).mainWordCount).toBeGreaterThan(149);
  });

  it("keeps short text blocks a page builder wraps in its widget class", () => {
    // Page builders wrap every block, text included, in `elementor-widget`.
    const block = (n: number) =>
      `<div class="elementor-element elementor-widget elementor-widget-text-editor"><div class="elementor-widget-container"><p>${PROSE(n)}</p></div></div>`;
    const html = `<html><body><main>${block(8)}${block(8)}${block(8)}</main></body></html>`;
    expect(read(html).mainWordCount).toBeGreaterThan(110);
  });

  it("still strips a builder block that names a frame word", () => {
    const html = `<html><body><main><p>${PROSE(30)}</p>
      <div class="elementor-widget elementor-widget-share-buttons">Teilen auf <a href="/s">Netzwerk</a></div></main></body></html>`;
    const without = read(
      html.replace(/<div class="elementor-widget elementor-widget-share-buttons">.*?<\/div>/s, ""),
    );
    expect(read(html).mainWordCount).toBe(without.mainWordCount);
  });

  it("leaves a hash of null for a page without text", () => {
    const signals = read("<html><body><main></main></body></html>");
    expect(signals.mainContentHash).toBeNull();
    expect(signals.mainWordCount).toBe(0);
  });

  it("picks the dominant article when there is no main", () => {
    const html = `<html><body>
      ${NAV(["A", "B"])}
      <article><p>${PROSE(50)}</p></article>
      <article><p>Kurz.</p></article>
      <div>Ein Randtext der nicht zählt.</div></body></html>`;
    const signals = read(html);
    expect(signals.mainWordCount).toBeGreaterThan(245);
    expect(signals.mainWordCount).toBeLessThan(260);
  });
});

describe("main content budget", () => {
  /** The `<body>` of a document, as the extractor receives it. */
  const bodyOf = (html: string): Element => {
    const document = parse(html);
    const html5 = document.childNodes.find(
      (node): node is Element => "tagName" in node && node.tagName === "html",
    )!;
    return html5.childNodes.find(
      (node): node is Element => "tagName" in node && node.tagName === "body",
    )!;
  };

  // The extractor's CPU time as a share of parsing the same page. A limit in
  // milliseconds depends on how fast and how busy the machine is; parsing walks
  // the same tree, so it slows down along with the extractor.
  function shareOfParsing(html: string): number {
    const body = bodyOf(html);
    const known = new Map<string, { internal: boolean; target: URL }>();
    const deps = {
      countWords: (text: string) => text.split(" ").length,
      resolveLink: (href: string) => {
        let link = known.get(href);
        if (!link) {
          link = {
            internal: true,
            target: new URL(href, "https://example.com/"),
          };
          known.set(href, link);
        }
        return link;
      },
    };
    // The first run pays for compiling.
    extractMainContent(body, deps);
    parse(html);
    const cpu = (since?: NodeJS.CpuUsage) =>
      (process.threadCpuUsage ?? process.cpuUsage).call(process, since);
    const cost = (work: () => void) => {
      const before = cpu();
      work();
      const used = cpu(before);
      return used.user + used.system;
    };
    // Alternating, so that a busy moment hits both.
    const extracting: number[] = [];
    const parsing: number[] = [];
    for (let round = 0; round < 7; round += 1) {
      extracting.push(cost(() => extractMainContent(body, deps)));
      parsing.push(cost(() => parse(html)));
    }
    return Math.min(...extracting) / Math.min(...parsing);
  }

  // Measured at 0.5 to 0.75, also on an overloaded machine. The version with
  // extra passes over the tree took 1.4 to 2.2.
  const LIMIT = 1.1;
  // On a busy machine the rounds can take longer than the default 5 s.
  const TIMEOUT_MS = 60_000;

  it("reads a 1 MiB card grid in about the time it takes to parse it", () => {
    const row = `<div class="card"><h3>Product name</h3><p>A short description
      with a handful of ordinary words in it.</p><a href="/p/1">More</a>
      <img src="/i.jpg" alt="x"></div>\n`;
    const html = `<html><head><title>Big</title></head><body>${row.repeat(
      Math.ceil(1_048_576 / row.length),
    )}</body></html>`.slice(0, 1_048_576);
    expect(shareOfParsing(html)).toBeLessThan(LIMIT);
  }, TIMEOUT_MS);

  // 3000 sections, so that the time is well above the timer's resolution.
  it("reads a long article with navigation, header, footer and aside in about the time it takes to parse it", () => {
    const items = (n: number, path: string) =>
      Array.from(
        { length: n },
        (_, i) => `<li><a href="/${path}/${i}">Punkt ${i}</a></li>`,
      ).join("");
    const article = Array.from(
      { length: 3000 },
      (_, i) =>
        `<h2>Abschnitt ${i}</h2><p>${PROSE(12)} <a href="/blog/${i}">Mehr</a></p>`,
    ).join("");
    const html = `<html lang="de"><head><title>t</title></head><body>
      <div id="cookie-banner" class="cookie-consent">Cookies <button>OK</button></div>
      <header class="site-header"><a href="/">Logo</a><nav class="main-nav"><ul>${items(40, "n")}</ul></nav></header>
      <div class="layout"><main><article><h1>Titel</h1>${article}</article></main>
      <aside class="sidebar"><ul>${items(60, "k")}</ul></aside></div>
      <footer class="site-footer"><ul>${items(40, "f")}</ul> © 2026</footer>
    </body></html>`;
    expect(shareOfParsing(html)).toBeLessThan(LIMIT);
  }, TIMEOUT_MS);
});

describe("onElement and keepText", () => {
  const bodyOf = (html: string): Element => {
    const root = parse(html).childNodes.find(
      (node): node is Element => "tagName" in node && node.tagName === "html",
    )!;
    return root.childNodes.find(
      (node): node is Element => "tagName" in node && node.tagName === "body",
    )!;
  };

  const deps = {
    countWords: (value: string) => value.split(/\s+/).filter(Boolean).length,
    resolveLink: () => null,
  };

  function run(html: string, extra: { keepText?: boolean } = {}) {
    const seen: [string, boolean][] = [];
    const result = extractMainContent(bodyOf(html), {
      ...deps,
      ...extra,
      onElement: (element, inContent) =>
        seen.push([element.tagName, inContent]),
    });
    return { seen, result };
  }

  const html = `<html><body>
    <nav><a href="/x">Menü</a></nav>
    <main><h1>Titel</h1><p>Inhalt <img src="a.png" alt="x"></p></main>
    <aside><p>Seitenleiste</p></aside>
    <footer><p>Fuß</p></footer>
    <iframe src="https://www.youtube.com/embed/a"></iframe>
    <script>var a = 1;</script>
  </body></html>`;

  it("marks the frame as not in content and main as in content", () => {
    const { seen } = run(html);
    const inContent = (tag: string) =>
      seen.filter(([t]) => t === tag).map(([, c]) => c);
    expect(inContent("nav")).toEqual([false]);
    expect(inContent("a")).toEqual([false]);
    expect(inContent("main")).toEqual([true]);
    expect(inContent("h1")).toEqual([true]);
    expect(inContent("img")).toEqual([true]);
    expect(inContent("aside")).toEqual([false]);
    expect(inContent("footer")).toEqual([false]);
  });

  it("never fires for an iframe or a script", () => {
    const tags = run(html).seen.map(([tag]) => tag);
    expect(tags).not.toContain("iframe");
    expect(tags).not.toContain("script");
  });

  it("returns the text the word count read, only when asked", () => {
    const kept = run(html, { keepText: true }).result;
    expect(kept.text).toBe("Titel Inhalt");
    expect(kept.wordCount).toBe(2);
    expect(run(html).result.text).toBeUndefined();
  });

  it("does not change what is counted", () => {
    const plain = extractMainContent(bodyOf(html), deps);
    const detailed = run(html, { keepText: true }).result;
    expect({ ...detailed, text: undefined }).toEqual({
      ...plain,
      text: undefined,
    });
  });
});
