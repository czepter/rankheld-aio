import { gunzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import {
  compressPayload,
  extractFailedAudits,
  lighthouseVersionOf,
  withoutScreenshots,
} from "../lighthouse-result";

/** A Lighthouse result, trimmed to what the readers look at. */
const result = {
  lighthouseVersion: "13.7.0",
  categories: {
    performance: {
      score: 0.6,
      auditRefs: [
        { id: "largest-contentful-paint", group: "metrics" },
        { id: "render-blocking-resources", group: "load-opportunities" },
        { id: "uses-long-cache-ttl", group: "diagnostics" },
        { id: "unused-javascript", group: "load-opportunities" },
        { id: "dom-size", group: "diagnostics" },
        { id: "font-display", group: "diagnostics" },
      ],
    },
    accessibility: {
      score: 0.8,
      auditRefs: [{ id: "image-alt", group: "a11y-names-labels" }],
    },
    "best-practices": {
      score: 1,
      auditRefs: [
        { id: "uses-http2" },
        // Also read under performance: the first category keeps it.
        { id: "unused-javascript" },
      ],
    },
    seo: { score: 1, auditRefs: [{ id: "document-title" }] },
  },
  audits: {
    "largest-contentful-paint": {
      score: 0.4,
      scoreDisplayMode: "numeric",
      numericValue: 4200,
      title: "Largest Contentful Paint",
    },
    "render-blocking-resources": {
      title: "Eliminate render-blocking resources",
      description: "Resources are blocking the first paint.",
      score: 0.5,
      scoreDisplayMode: "metricSavings",
      displayValue: "Potential savings of 1,200 ms",
      details: { type: "opportunity", overallSavingsMs: 1200 },
      metricSavings: { FCP: 1200, LCP: 800, CLS: 0 },
    },
    "unused-javascript": {
      title: "Reduce unused JavaScript",
      description: "Reduce unused JavaScript.",
      score: 0.3,
      scoreDisplayMode: "metricSavings",
      displayValue: "Potential savings of 340 KiB",
      details: {
        overallSavingsMs: 300,
        overallSavingsBytes: 348_160,
      },
    },
    "uses-long-cache-ttl": {
      title: "Serve static assets with an efficient cache policy",
      description: "A long cache lifetime speeds up repeat visits.",
      score: 0.2,
      scoreDisplayMode: "numeric",
      displayValue: "12 resources found",
      details: { overallSavingsBytes: 90_000 },
    },
    "dom-size": {
      title: "Avoid an excessive DOM size",
      description: "",
      score: 0.95,
      scoreDisplayMode: "numeric",
    },
    "font-display": {
      title: "All text remains visible during webfont loads",
      description: "",
      score: null,
      scoreDisplayMode: "informative",
    },
    "image-alt": {
      title: "Image elements do not have [alt] attributes",
      description: "Add alt text.",
      score: 0,
      scoreDisplayMode: "binary",
    },
    "uses-http2": {
      title: "Does not use HTTP/2",
      description: "",
      score: 0,
      scoreDisplayMode: "notApplicable",
    },
    "document-title": {
      title: "Document has a title",
      description: "",
      score: 1,
      scoreDisplayMode: "binary",
    },
    "screenshot-thumbnails": { details: { items: ["data:image/jpeg;base64"] } },
    "final-screenshot": { details: { data: "data:image/webp;base64" } },
  },
  fullPageScreenshot: { screenshot: { data: "data:image/webp;base64" } },
};

describe("extractFailedAudits", () => {
  const audits = extractFailedAudits(result);

  it("keeps audits below 0.9 with a numeric, binary or metric-savings display", () => {
    expect(audits.map((audit) => audit.id)).toEqual([
      "render-blocking-resources",
      "unused-javascript",
      "uses-long-cache-ttl",
      "image-alt",
    ]);
  });

  it("leaves out passed, informative, not applicable and metric audits", () => {
    const ids = audits.map((audit) => audit.id);
    for (const left of [
      "dom-size",
      "font-display",
      "uses-http2",
      "document-title",
      "largest-contentful-paint",
    ]) {
      expect(ids).not.toContain(left);
    }
  });

  it("orders by category, then by savings", () => {
    expect(audits.map((audit) => audit.category)).toEqual([
      "performance",
      "performance",
      "performance",
      "accessibility",
    ]);
  });

  it("takes savings where the audit has them and null otherwise", () => {
    expect(audits[0]).toEqual({
      id: "render-blocking-resources",
      category: "performance",
      title: "Eliminate render-blocking resources",
      description: "Resources are blocking the first paint.",
      score: 0.5,
      displayValue: "Potential savings of 1,200 ms",
      savingsMs: 1200,
      savingsBytes: null,
      metricSavings: { FCP: 1200, LCP: 800, CLS: 0 },
    });
    expect(audits[1]).toMatchObject({
      savingsMs: 300,
      savingsBytes: 348_160,
      metricSavings: null,
    });
    expect(audits[3]).toMatchObject({
      savingsMs: null,
      savingsBytes: null,
      displayValue: null,
    });
  });

  it("reads a result wrapped in `data` and answers [] for anything else", () => {
    expect(extractFailedAudits({ data: result })).toHaveLength(4);
    expect(extractFailedAudits({ data: { metrics: { lcp: 1 } } })).toEqual([]);
    expect(extractFailedAudits(null)).toEqual([]);
  });
});

describe("lighthouseVersionOf", () => {
  it("reads the version of the result", () => {
    expect(lighthouseVersionOf(result)).toBe("13.7.0");
    expect(lighthouseVersionOf({ data: result })).toBe("13.7.0");
    expect(lighthouseVersionOf({})).toBeNull();
  });
});

describe("the payload", () => {
  it("has no screenshot audit and no full-page screenshot", () => {
    const slim = withoutScreenshots(result) as {
      audits: Record<string, unknown>;
    } & Record<string, unknown>;
    expect(Object.keys(slim.audits)).not.toContain("screenshot-thumbnails");
    expect(Object.keys(slim.audits)).not.toContain("final-screenshot");
    expect(slim).not.toHaveProperty("fullPageScreenshot");
    expect(slim.audits["render-blocking-resources"]).toBeDefined();
  });

  it("compresses into valid JSON that still has the audits", () => {
    const text = gunzipSync(compressPayload(result)).toString("utf8");
    const parsed = JSON.parse(text) as { audits: Record<string, unknown> };
    expect(parsed.audits["unused-javascript"]).toBeDefined();
    expect(text).not.toContain("screenshot-thumbnails");
    expect(text).not.toContain("data:image");
  });
});
