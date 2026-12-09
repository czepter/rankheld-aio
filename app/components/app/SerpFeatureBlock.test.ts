import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "SerpFeatureBlock.vue"),
  "utf8",
);

describe("SerpFeatureBlock", () => {
  it("renders the block's own items, not just its type", () => {
    expect(source).toContain("props.items");
    expect(source).toContain("item.title");
    expect(source).toContain("item.domain");
  });

  it("names ownership as a state, without explaining it", () => {
    expect(source).toContain("featureBlock.notCited");
    expect(source).not.toMatch(/erklär|bedeutet|weil /i);
  });

  it("gives ai_overview citation chips distinct from the plain list treatment", () => {
    expect(source).toContain("ai_overview");
  });

  it("uses the not-listed state for non-ai_overview feature types", () => {
    expect(source).toContain("featureBlock.notListed");
  });

  it("uses the owned state and item count from i18n", () => {
    expect(source).toContain("featureBlock.owned");
    expect(source).toContain("featureBlock.itemCount");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("shows the rating next to a listing's title when the item carries one", () => {
    expect(source).toContain("item.rating");
    expect(source).toContain("item.rating.value");
    expect(source).toContain("item.rating.votesCount");
    expect(source).toMatch(/v-if="item\.rating"/);
  });
});

describe("SerpFeatureBlock: compare_sites", () => {
  const start = source.indexOf(
    `<template v-else-if="type === 'compare_sites'">`,
  );
  // Everything between the branch's opening tag and the generic list that
  // follows it, so text elsewhere in the file cannot satisfy an assertion.
  const branch = source.slice(
    start,
    source.indexOf('<ul v-else class="mt-2 space-y-1">'),
  );
  const openingTags = branch.match(/<(?:span|div|li|ul|p)\b[^>]*>/g) ?? [];
  const classOf = (tag: string | undefined) =>
    tag?.match(/\sclass="([^"]*)"/)?.[1]?.split(/\s+/) ?? [];

  it("has its own branch", () => {
    expect(start).toBeGreaterThan(-1);
    expect(branch.length).toBeGreaterThan(0);
  });

  it("titles the block from i18n, only for this type", () => {
    expect(branch).toContain('t("serp.features.compareSites")');
    expect(source.split("serp.features.compareSites")).toHaveLength(2);
  });

  it("shows the stored spot, never the loop index", () => {
    expect(branch).toMatch(/\{\{\s*item\.rank\s*\}\}/);
    expect(branch).not.toMatch(/\{\{[^}]*\bindex\b[^}]*\}\}/);
    expect(source.split("item.rank")).toHaveLength(2);
  });

  it("shows the domain only when there is one, and never source or url", () => {
    expect(branch).toMatch(/<span\s+v-if="item\.domain"/);
    expect(branch).toMatch(/\{\{\s*item\.domain\s*\}\}/);
    expect(source).not.toContain("item.source");
    expect(source).not.toContain("item.url");
    expect(branch).not.toContain("<a ");
    expect(branch).not.toContain("item.cid");
  });

  it("marks own entries with tint and tag, through the list's matcher", () => {
    expect(source).toContain(
      "isOwnDomain: (domain: string | null | undefined) => boolean;",
    );
    expect(branch).toContain(
      `:class="props.isOwnDomain(item.domain) ? 'bg-blue/10' : ''"`,
    );
    expect(branch).toMatch(
      /<span\s+v-if="props\.isOwnDomain\(item\.domain\)"[^>]*>\{\{ t\("serp\.detail\.ownDomainTag"\) \}\}<\/span/,
    );
    expect(source).not.toContain("replace(/^www");
  });

  it("never lets the spot or own tag shrink", () => {
    const spot = branch.match(/<span class="[^"]*tabular-nums[^"]*">/)?.[0];
    const tag = openingTags.find((t) =>
      t.includes('v-if="props.isOwnDomain(item.domain)"'),
    );
    expect(classOf(spot)).toContain("shrink-0");
    expect(classOf(tag)).toContain("shrink-0");
  });

  it("truncates title and domain independently and keeps both reachable", () => {
    const title = openingTags.find((t) =>
      t.includes(':title="item.title ?? undefined"'),
    );
    const domain = openingTags.find((t) => t.includes(':title="item.domain"'));
    for (const tag of [title, domain]) {
      expect(classOf(tag)).toContain("min-w-0");
      expect(classOf(tag)).toContain("truncate");
    }
  });
});

describe("SerpFeatureBlock: questions and opening", () => {
  it("summarises questions and how many the own domain or profile answers", () => {
    expect(source).toContain("featureBlock.questions");
    expect(source).toContain("featureBlock.answeredOne");
    expect(source).toContain("featureBlock.answeredNone");
    expect(source).toContain("isOwnItem");
  });

  it("lists the question text and can be opened from outside", () => {
    expect(source).toContain("item.question");
    expect(source).toContain("props.open");
  });
});
