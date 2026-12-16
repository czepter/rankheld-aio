import { describe, expect, it } from "vitest";

import { fixture, page, readContent } from "../__helpers__/html";

describe("fixtures", () => {
  it("counts a full blog page", () => {
    const result = readContent(fixture("blog-full.html"));
    expect(result).toMatchObject({
      images: 2,
      imagesMissingAlt: 1,
      videos: 2,
      lists: 1,
      tables: 1,
      questionsAnswered: 3,
    });
    expect(
      result.headings.map((h) => `${h.level}:${h.text}`).slice(0, 3),
    ).toEqual([
      "1:Hochzeitsfotograf Jena für euren Tag",
      "2:Preise und Pakete",
      "2:Ablauf am Hochzeitstag",
    ]);
  });

  it("does not count navigation or footer elements", () => {
    const result = readContent(fixture("nav-heavy.html"));
    expect(result).toMatchObject({ images: 0, lists: 0, videos: 0 });
  });
});

describe("images", () => {
  it("skips a tiny image and counts a missing alt only when the attribute is absent", () => {
    const result = readContent(
      page(
        `<main><img src="a" alt="x"><img src="b" alt=""><img src="c"><img src="d" width="1" height="1"><img src="e" height="2"></main>`,
      ),
    );
    expect(result.images).toBe(3);
    expect(result.imagesMissingAlt).toBe(1);
  });
});

describe("videos", () => {
  it("counts video tags, lite embeds and iframes of known hosts", () => {
    const hosts = [
      "https://www.youtube.com/embed/a",
      "https://youtu.be/a",
      "https://player.vimeo.com/video/1",
      "https://www.dailymotion.com/embed/video/x",
      "https://fast.wistia.net/embed/iframe/x",
      "https://www.loom.com/embed/x",
    ];
    const body = `<main><video></video><lite-youtube></lite-youtube><lite-vimeo></lite-vimeo>${hosts
      .map((src) => `<iframe src="${src}"></iframe>`)
      .join("")}<iframe src="https://maps.example/embed"></iframe></main>`;
    expect(readContent(page(body)).videos).toBe(3 + hosts.length);
  });

  it("ignores a video iframe in the navigation and reads data-src", () => {
    const body = `<nav><iframe src="https://www.youtube.com/embed/a"></iframe></nav><main><iframe data-src="https://vimeo.com/1"></iframe></main>`;
    expect(readContent(page(body)).videos).toBe(1);
  });
});

describe("lists and tables", () => {
  it("separates a link list from a content list", () => {
    const body = `<main>
      <ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>
      <ul><li>Erster Punkt</li><li><a href="/c">Zweiter</a> mit Text</li></ul>
      <ul><li>Nur einer</li></ul>
      <ol><li>Eins</li><li>Zwei</li></ol></main>`;
    expect(readContent(page(body)).lists).toBe(2);
  });

  it("skips a layout table and a table with one row", () => {
    const body = `<main>
      <table role="presentation"><tr><td>a</td></tr><tr><td>b</td></tr></table>
      <table><tr><td>a</td></tr></table>
      <table><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody></table></main>`;
    expect(readContent(page(body)).tables).toBe(1);
  });
});

describe("questions with an answer", () => {
  const answer =
    "Das ist eine ausführliche Antwort mit mehr als acht Worten, damit sie als Antwort zählt.";

  it("accepts a question mark and a German question word", () => {
    const body = `<main>
      <h2>Was kostet eine Hochzeit?</h2><p>${answer}</p>
      <h2>Wie lange dauert die Bearbeitung</h2><p>${answer}</p>
      <h3>Unsere Leistungen im Überblick</h3><p>${answer}</p></main>`;
    expect(readContent(page(body)).questionsAnswered).toBe(2);
  });

  it("does not take statement headings for questions", () => {
    const body = `<main>
      <h2>Was wir bieten</h2><p>${answer}</p>
      <h2>Wer wir sind</h2><p>${answer}</p>
      <h2>Wie wir arbeiten</h2><p>${answer}</p>
      <h2>Wer sind wir?</h2><p>${answer}</p></main>`;
    expect(readContent(page(body)).questionsAnswered).toBe(1);
  });

  it("needs eight words and no heading in between", () => {
    const body = `<main>
      <h2>Wie viel kostet das?</h2><p>Zu kurz.</p>
      <h2>Wann sollte man buchen?</h2><h3>Unterpunkt</h3><p>${answer}</p></main>`;
    expect(readContent(page(body)).questionsAnswered).toBe(0);
  });

  it("falls back to the parent's next sibling", () => {
    const body = `<main><div><h2>Wer macht die Nachbearbeitung?</h2></div><div>${answer}</div></main>`;
    expect(readContent(page(body)).questionsAnswered).toBe(1);
  });

  it("counts a details block once", () => {
    const body = `<main><details><summary>Gibt es eine Anzahlung?</summary>${answer}</details>
      <details><summary>Gibt es Rabatt?</summary>Nein.</details></main>`;
    expect(readContent(page(body)).questionsAnswered).toBe(1);
  });
});
