import { describe, expect, it } from "vitest";

import { preferRendered, shouldRender } from "../extract";
import { comparisonSignals, fixture, page } from "../__helpers__/html";

const long =
  "Dieser Text ist lang genug und handelt von Hochzeitsfotografie, Ablauf, Preisen und Paketen für Paare in Jena und Umgebung.";

describe("extractComparisonSignals", () => {
  it("reads the H1 from the whole document", () => {
    const article = comparisonSignals(
      page(
        `<article><header class="entry-header"><h1>Hochzeitsfotograf Jena</h1></header><p>${long}</p></article>`,
      ),
    );
    expect(article.signals?.headings.h1).toBe(1);
    expect(article.signals?.content.keywordInH1).toBe("exact");

    const hero = comparisonSignals(
      page(
        `<header><h1>Hochzeitsfotograf Jena</h1></header><main><p>${long}</p></main>`,
      ),
    );
    expect(hero.signals?.headings.h1).toBe(1);
    expect(hero.signals?.content.keywordInH1).toBe("exact");
  });

  it("stores the best match over the content subheadings", () => {
    const { signals } = comparisonSignals(
      page(
        `<main><h1>Hallo</h1><h2>Fotos</h2><h3>Der Hochzeitsfotograf</h3><p>${long}</p></main>`,
      ),
    );
    expect(signals?.headings.keywordInSubheadings).toBe("partial");
    expect(signals?.headings.h2).toBe(1);
    expect(signals?.headings.h3).toBe(1);
  });

  it("uses empty strings for what is absent and none without an H1", () => {
    const { signals } = comparisonSignals(
      "<!DOCTYPE html><html><body><main><p>" +
        long +
        "</p></main></body></html>",
    );
    expect(signals).toMatchObject({
      search: {
        title: "",
        titleLength: 0,
        titleMatch: "none",
        metaDescription: "",
        canonical: "",
      },
      content: { keywordInH1: "none" },
      headings: { h1: 0, keywordInSubheadings: "none" },
      trust: { authorName: "", datePublished: "", dateModified: "" },
    });
  });

  it("counts code points in the title", () => {
    const { signals } = comparisonSignals(
      page(`<main><p>${long}</p></main>`, ""),
    );
    expect(signals?.search.titleLength).toBe(1);
    const emoji = comparisonSignals(
      `<!DOCTYPE html><html><head><title>Fotos 📸 für Jena</title></head><body><main><p>${long}</p></main></body></html>`,
    );
    expect(emoji.signals?.search.titleLength).toBe(
      [..."Fotos 📸 für Jena"].length,
    );
  });

  it("reads the whole blog-full page", () => {
    const { signals } = comparisonSignals(fixture("blog-full.html"), {
      paaQuestions: [
        "Was kostet ein Hochzeitsfotograf in Jena?",
        "Wer zahlt den Fotografen?",
      ],
    });
    expect(signals).toMatchSnapshot();
  });

  it("handles a page without semantic markup", () => {
    const { signals } = comparisonSignals(fixture("no-main.html"));
    expect(signals?.content.mainWordCount).toBeGreaterThan(20);
    expect(signals?.headings.h1).toBe(1);
  });

  it("flags noindex and a foreign canonical", () => {
    const { signals } = comparisonSignals(fixture("noindex-canonical.html"));
    expect(signals?.search.indexable).toBe(false);
    expect(signals?.search.notIndexableReasons).toEqual([
      "noindex_meta",
      "canonical_elsewhere",
    ]);
    expect(signals?.search.canonical).toBe(
      "https://anderer-host.example/seite",
    );
  });

  it("separates the frame from the content", () => {
    const { signals } = comparisonSignals(fixture("nav-heavy.html"));
    expect(signals?.content.mainWordCount).toBeLessThan(20);
    expect(signals?.links.internal).toBeGreaterThan(50);
    expect(signals?.links.internalInContent).toBe(0);
  });

  it("is null when the document cannot be read", () => {
    const deep = "<div>".repeat(1_500) + "x";
    expect(comparisonSignals(deep).signals).toBeNull();
  });
});

describe("render fallback", () => {
  it("asks for rendering a script shell and not a full page", () => {
    const shell = comparisonSignals(fixture("shell-spa.html")).base;
    expect(shouldRender(shell)).toBe(true);
    expect(
      shouldRender(comparisonSignals(fixture("blog-full.html")).base),
    ).toBe(false);
  });

  it("prefers the rendered page only when it has clearly more text", () => {
    const shell = comparisonSignals(fixture("shell-spa.html")).base;
    const rendered = comparisonSignals(fixture("blog-full.html"), {
      rendered: true,
    }).base;
    expect(preferRendered(shell, rendered)).toBe(true);
    expect(preferRendered(rendered, shell)).toBe(false);
    expect(preferRendered(rendered, rendered)).toBe(false);
  });
});
