import { describe, expect, it } from "vitest";

import { extractPageSignals } from "../extract-page-signals";
import {
  mergeRenderedSignals,
  pageSignalColumns,
} from "../page-signal-columns";

const read = (body: string, truncated = false) =>
  extractPageSignals({
    body,
    headers: new Headers(),
    finalUrl: "https://example.test/",
    truncated,
    siteHosts: ["example.test"],
  });

const SHELL = `<head><title>Loading</title>
  <meta name="description" content="Shell"></head><body></body>`;

describe("rendered over fetched signals", () => {
  it("takes what the rendered document has and keeps the rest", () => {
    const merged = mergeRenderedSignals(
      read(SHELL),
      read("<title>Story</title><h1>Hydrated words</h1>"),
    );

    expect(merged).toMatchObject({
      title: "Story",
      metaDescription: "Shell",
      h1Count: 1,
      wordCount: 2,
    });
  });

  // "Story" is the title, in the head: the rendered body has no words.
  it("keeps count and hash together when the render shows no words", () => {
    const fetched = read("<p>three plain words</p>");

    const merged = mergeRenderedSignals(fetched, read("<title>Story</title>"));

    expect(merged.wordCount).toBe(3);
    expect(merged.contentHash).toBe(fetched.contentHash);
  });

  it("stores whether the document read was cut", () => {
    expect(pageSignalColumns(read("<p>x", true)).htmlTruncated).toBe(true);
    expect(
      mergeRenderedSignals(read("<p>x", true), read("<p>x y")).truncated,
    ).toBe(false);
  });
});
