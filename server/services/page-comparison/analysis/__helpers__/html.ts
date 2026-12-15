import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  extractPageSignals,
  type DetailCollector,
  type DocumentView,
} from "#server/services/crawl/extract-page-signals";
import { readJsonLd } from "#server/services/crawl/structured-data/extract";

import { createContentCollector } from "../content-elements";
import { createTrustCollector, jsonLdTexts } from "../trust-signals";
import { extractComparisonSignals, type ExtractInput } from "../extract";

export const PAGE = "https://www.fotograf-beispiel.de/hochzeitsfotograf-jena/";
export const KEYWORD = "hochzeitsfotograf jena";
export const NOW = new Date("2026-12-14T00:00:00Z");

export const fixture = (name: string) =>
  readFileSync(join(__dirname, "../__tests__/fixtures", name), "utf8");

export const page = (body: string, head = "") =>
  `<!DOCTYPE html><html lang="de"><head><title>T</title>${head}</head><body>${body}</body></html>`;

export function comparisonSignals(
  body: string,
  over: Partial<ExtractInput> = {},
) {
  return extractComparisonSignals({
    body,
    headers: new Headers({ "content-type": "text/html" }),
    finalUrl: PAGE,
    truncated: false,
    keyword: KEYWORD,
    paaQuestions: [],
    now: NOW,
    transport: {
      httpStatus: 200,
      redirectCount: 0,
      contentType: "text/html",
      contentBytes: body.length,
      responseTimeMs: 50,
    },
    rendered: false,
    ...over,
  });
}

/** Runs one detail collector over a document and returns what it read. */
export function collect<T>(
  body: string,
  build: (view: () => DocumentView | null) => {
    collector: Pick<DetailCollector, "onElement">;
    read: (view: DocumentView) => T;
  },
  finalUrl = PAGE,
  siteHosts = ["www.fotograf-beispiel.de", "fotograf-beispiel.de"],
): T {
  let captured: DocumentView | null = null;
  const { collector, read } = build(() => captured);
  let out: T | undefined;
  extractPageSignals({
    body,
    headers: new Headers({ "content-type": "text/html" }),
    finalUrl,
    truncated: false,
    siteHosts,
    detail: {
      onElement: (element, inContent) =>
        collector.onElement(element, inContent),
      finish(view) {
        captured = view;
        out = read(view);
      },
    },
  });
  return out as T;
}

export const readContent = (body: string) =>
  collect(body, () => {
    const content = createContentCollector();
    return {
      collector: content.collector,
      read: (view) => content.result(view),
    };
  });

export const readTrust = (body: string, now = NOW) =>
  collect(body, () => {
    const trust = createTrustCollector(now);
    return {
      collector: trust.collector,
      read: (view) => trust.result(view, readJsonLd(jsonLdTexts(view))),
    };
  });
