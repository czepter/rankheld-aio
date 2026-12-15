import { describe, expect, it } from "vitest";

import { fixture, NOW, page, readTrust } from "../__helpers__/html";

const ld = (json: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(json)}</script>`;

describe("blog-full", () => {
  it("reads every signal from the fixture", () => {
    expect(readTrust(fixture("blog-full.html"))).toEqual({
      authorName: "Lena Beispiel",
      authorPageLinked: true,
      datePublished: "2024-03-05T00:00:00.000Z",
      dateModified: "2025-06-01T08:00:00.000Z",
      aboutLinked: true,
      imprintLinked: true,
      contactLinked: true,
      reviews: { count: 37, ratingValue: 4.9 },
      structuredDataTypes: [
        "AggregateRating",
        "Article",
        "BreadcrumbList",
        "LocalBusiness",
        "Person",
      ],
      externalSources: 3,
    });
  });
});

describe("author", () => {
  it("prefers JSON-LD, then meta, then rel=author, then itemprop", () => {
    expect(
      readTrust(
        page(
          "<main>x</main>",
          ld({ "@type": "Article", author: "Anna Autorin" }),
        ),
      ).authorName,
    ).toBe("Anna Autorin");
    expect(
      readTrust(
        page(
          "<main>x</main>",
          ld({
            "@type": "Article",
            author: [{ "@type": "Person", name: "Bert" }],
          }),
        ),
      ).authorName,
    ).toBe("Bert");
    expect(
      readTrust(
        page("<main>x</main>", '<meta name="author" content=" Meta Name ">'),
      ).authorName,
    ).toBe("Meta Name");
    expect(
      readTrust(page('<main><a rel="author" href="/a">Rel Name</a></main>'))
        .authorName,
    ).toBe("Rel Name");
    expect(
      readTrust(
        page(
          '<main><span itemprop="author"><span itemprop="name">Item Name</span> Rest</span></main>',
        ),
      ).authorName,
    ).toBe("Item Name");
  });

  it("is empty without an author and cut at 120 characters", () => {
    expect(readTrust(page("<main>x</main>")).authorName).toBe("");
    expect(
      readTrust(
        page(
          "<main>x</main>",
          `<meta name="author" content="${"a".repeat(200)}">`,
        ),
      ).authorName,
    ).toHaveLength(120);
  });

  it("finds an author page by class, not by an external link", () => {
    expect(
      readTrust(
        page(
          '<main><div class="post-author"><a href="/team/anna">Anna</a></div></main>',
        ),
      ).authorPageLinked,
    ).toBe(true);
    expect(
      readTrust(
        page(
          '<main><div class="author"><a href="https://x.example/a">Anna</a></div></main>',
        ),
      ).authorPageLinked,
    ).toBe(false);
    expect(
      readTrust(page('<main><a href="/a">Anna</a></main>')).authorPageLinked,
    ).toBe(false);
  });
});

describe("dates", () => {
  it("takes the earliest published and the latest modified over all sources", () => {
    const head =
      ld({
        "@type": "Article",
        datePublished: "2024-05-01",
        dateModified: "2024-06-01",
      }) +
      '<meta property="article:published_time" content="2023-01-15T08:00:00Z">' +
      '<meta property="article:modified_time" content="2025-02-01T08:00:00Z">';
    const trust = readTrust(
      page(
        '<main><time datetime="2022-12-24" class="entry-date">x</time><time itemprop="dateModified" datetime="2025-03-01">y</time></main>',
        head,
      ),
    );
    expect(trust.datePublished).toBe("2022-12-24T00:00:00.000Z");
    expect(trust.dateModified).toBe("2025-03-01T00:00:00.000Z");
  });

  it("reads a meta date and Dublin Core", () => {
    expect(
      readTrust(
        page(
          "<main>x</main>",
          '<meta name="DC.date.issued" content="2024-01-02">',
        ),
      ).datePublished,
    ).toBe("2024-01-02T00:00:00.000Z");
    expect(
      readTrust(
        page(
          "<main>x</main>",
          '<meta name="last-modified" content="2024-02-03">',
        ),
      ).dateModified,
    ).toBe("2024-02-03T00:00:00.000Z");
  });

  it("rejects a future date and the year 1990", () => {
    const trust = readTrust(
      page(
        "<main>x</main>",
        ld({
          "@type": "Article",
          datePublished: "1990-01-01",
          dateModified: "2027-05-01",
        }),
      ),
    );
    expect(trust.datePublished).toBe("");
    expect(trust.dateModified).toBe("");
  });
});

describe("links", () => {
  it("finds imprint, contact and about in the footer, internal only", () => {
    const trust = readTrust(
      page(
        '<main>x</main><footer><a href="/impressum">Impressum</a><a href="/kontakt">Kontakt</a><a href="/ueber-uns">Wir</a></footer>',
      ),
    );
    expect(trust).toMatchObject({
      imprintLinked: true,
      contactLinked: true,
      aboutLinked: true,
    });
  });

  it("matches by anchor text and ignores external and home links", () => {
    expect(
      readTrust(page('<footer><a href="/rechtliches">Impressum</a></footer>'))
        .imprintLinked,
    ).toBe(true);
    expect(
      readTrust(
        page(
          '<footer><a href="https://x.example/impressum">Impressum</a></footer>',
        ),
      ).imprintLinked,
    ).toBe(false);
    expect(
      readTrust(page('<footer><a href="/">Kontakt</a></footer>')).contactLinked,
    ).toBe(false);
  });
});

describe("about page", () => {
  const about = (nav: string) =>
    readTrust(page(`<nav>${nav}</nav><main>x</main>`)).aboutLinked;

  it("counts an about page by whole path segment or whole words", () => {
    expect(about('<a href="/team/">Mehr</a>')).toBe(true);
    expect(about('<a href="/ueber-mich.html">Mehr</a>')).toBe(true);
    expect(about('<a href="/info">Über uns</a>')).toBe(true);
    expect(about('<a href="/info">About us</a>')).toBe(true);
  });

  it("does not count navigation links that only contain the word", () => {
    expect(about('<a href="/portraitfotografie/">Portraits</a>')).toBe(false);
    expect(about('<a href="/teamevents/">Teamevents</a>')).toBe(false);
    expect(about('<a href="/steam-guide/">Fotos für Unternehmen</a>')).toBe(
      false,
    );
    expect(about('<a href="/leistungen/unternehmensfotos">Firmen</a>')).toBe(
      false,
    );
  });
});

describe("reviews", () => {
  it("reads aggregateRating on a node, inside a graph and from review arrays", () => {
    expect(
      readTrust(
        page(
          "<main>x</main>",
          ld({
            "@type": "LocalBusiness",
            aggregateRating: {
              "@type": "AggregateRating",
              ratingValue: 4.5,
              ratingCount: 12,
            },
          }),
        ),
      ).reviews,
    ).toEqual({ count: 12, ratingValue: 4.5 });
    expect(
      readTrust(
        page(
          "<main>x</main>",
          ld({
            "@graph": [
              {
                "@type": "Product",
                review: [{ "@type": "Review" }, { "@type": "Review" }],
              },
            ],
          }),
        ),
      ).reviews,
    ).toEqual({ count: 2, ratingValue: null });
  });

  it("is zero without structured reviews", () => {
    expect(readTrust(page("<main>x</main>")).reviews).toEqual({
      count: 0,
      ratingValue: null,
    });
  });
});

describe("external sources", () => {
  it("excludes social, share links and counts a host and path once", () => {
    const body = `<main>
      <a href="https://quelle.example/a?x=1">a</a><a href="https://quelle.example/a?y=2">dup</a>
      <a href="https://quelle.example/b">b</a>
      <a href="https://www.facebook.com/x">fb</a><a href="https://x.com/i">x</a>
      <a href="https://maps.app.goo.gl/abc">map</a><a href="https://www.google.com/maps/place/x">map2</a>
      <a href="https://blog.example/share?u=1">share</a>
      <a href="/intern">intern</a></main>
      <aside><a href="https://sidebar.example/z">z</a></aside>`;
    expect(readTrust(page(body)).externalSources).toBe(2);
  });
});

describe("structured data types", () => {
  it("comes from the page's structured data", () => {
    expect(
      readTrust(
        page("<main>x</main>", ld({ "@type": ["Article", "WebPage"] })),
        NOW,
      ).structuredDataTypes,
    ).toEqual(["Article", "WebPage"]);
    expect(readTrust(page("<main>x</main>")).structuredDataTypes).toEqual([]);
  });
});
