import { describe, expect, it } from "vitest";

import { extractPageSignals } from "../extract-page-signals";
import { EXTRACTION_VERSION, normaliseForHash } from "../main-content";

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
