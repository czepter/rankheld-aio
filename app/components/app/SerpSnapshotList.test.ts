import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "SerpSnapshotList.vue"),
  "utf8",
);

describe("SerpSnapshotList", () => {
  it("matches own results the same way the features card does — www and subdomains included", () => {
    expect(source).toContain("isOwnDomain");
    expect(source).toContain("replace(/^www\\./");
    expect(source).toContain("endsWith(");
    expect(source).not.toContain("item.domain === snapshot.ownDomain");
  });

  it("names the measurement date and the window each delta is against", () => {
    expect(source).toContain("measuredAt");
    expect(source).toContain("previousMeasuredAt");
    expect(source).toContain("snapshot.measuredHeading");
  });

  it("interleaves SERP features via the behaviorally-tested merge util instead of a bare organic ladder", () => {
    // The sort/merge logic itself is pure and lives in
    // ~/utils/serp-snapshot-merge with real behavioral coverage in
    // app/utils/__tests__/serp-snapshot-merge.test.ts — source-text
    // assertions here just pin that this component is wired to it, not the
    // sort algorithm (which can't be exercised without mounting).
    expect(source).toContain("mergeSnapshotRows");
    expect(source).toContain("mergedRows");
  });

  it("windows the list and offers a jump to the own result", () => {
    expect(source).toContain("VISIBLE_LIMIT");
    expect(source).toContain("showAll");
    expect(source).toContain("jumpToOwnResult");
  });

  it("derives hidden-ness from the own row's real merged index, not the organic-only ownRank", () => {
    // ownRank is organic-only, so it desyncs from the row's actual position
    // once a feature block sorts ahead of it — see ownRowIndex's behavioral
    // test for a worked example. Pin that the fix (index-based) is wired in
    // and the bug (ownRank compared directly against the window) is gone.
    expect(source).toContain("ownRowIndex");
    expect(source).not.toContain("snapshot.ownRank > VISIBLE_LIMIT");
    expect(source).not.toContain("props.snapshot.ownRank > VISIBLE_LIMIT");
  });

  it("guards the empty state against non-empty featureItems with zero organic results", () => {
    expect(source).not.toContain('v-if="snapshot.items.length === 0"');
    expect(source).toContain('v-if="mergedRows.length === 0"');
  });

  it("windows by organic-row count, not raw merged-row count, so unpositioned feature blocks can't crowd out every organic result", () => {
    // A plain mergedRows.slice(0, VISIBLE_LIMIT) can fill the whole default
    // window with feature blocks that have no known page position — see
    // windowByOrganicCount's doc comment in ~/utils/serp-snapshot-merge.
    expect(source).toContain("windowByOrganicCount");
    expect(source).not.toMatch(
      /mergedRows\.value\.slice\(0,\s*VISIBLE_LIMIT\)/,
    );
  });

  it("counts organic results, not feature blocks, in the show-all label", () => {
    expect(source).toContain("organicCount");
    expect(source).toMatch(
      /\$t\(\s*"serp\.detail\.snapshot\.showAll",\s*\{ count: organicCount \},\s*organicCount,?\s*\)/,
    );
  });

  it("guards the footer against rendering an empty or stray bordered strip", () => {
    expect(source).toContain("showFooter");
    expect(source).toContain('v-if="showFooter"');
  });

  it("stamps the own-result id on only the first matching row, so a cannibalizing keyword doesn't duplicate DOM ids", () => {
    expect(source).toContain("firstOwnRowKey");
    expect(source).toContain(
      "row.key === firstOwnRowKey ? ownRowId : undefined",
    );
  });

  it("orders :id before :class on the row (vue/attributes-order)", () => {
    const idIndex = source.indexOf(':id="row.key === firstOwnRowKey');
    const rowLiIndex = source.indexOf("<li");
    const rowClassIndex = source.indexOf(':class="', rowLiIndex);
    expect(idIndex).toBeGreaterThan(-1);
    expect(rowClassIndex).toBeGreaterThan(-1);
    // :id must appear before the row's :class binding in source order.
    expect(idIndex).toBeLessThan(rowClassIndex);
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("formats the snapshot date in UTC — a bare calendar date must not shift a day west of Greenwich", () => {
    expect(source).toContain('timeZone: "UTC"');
  });

  it("marks tracked competitors in the SERP with their label", () => {
    expect(source).toContain(":is-competitor=");
    expect(source).toContain(":competitor-label=");
    expect(source).toContain("isCompetitorDomain");
    expect(source).toContain("competitorLabelFor");
  });

  it("matches competitor domains using the same www/subdomain normalization as isOwnDomain, preventing the bug where two comparisons in one component disagree", () => {
    // Both isOwnDomain and matchedCompetitor must normalize domain inputs identically.
    // The codebase has previously shipped a bug where isOwnDomain normalized a domain
    // (www. and case-insensitive) but a competitor match didn't, causing one to claim
    // ownership while the other didn't. Pin that both use the same pattern.
    expect(source).toContain("function isOwnDomain");
    expect(source).toContain("function matchedCompetitor");
    // Both must normalize: strip www. and lowercase
    const isOwnDomainFunc = source.substring(
      source.indexOf("function isOwnDomain"),
      source.indexOf("}", source.indexOf("function isOwnDomain")) + 1,
    );
    const matchedCompetitorFunc = source.substring(
      source.indexOf("function matchedCompetitor"),
      source.indexOf("}", source.indexOf("function matchedCompetitor")) + 1,
    );
    // Both use .replace(/^www\./, "").toLowerCase()
    expect(isOwnDomainFunc).toContain("replace(/^www\\./");
    expect(isOwnDomainFunc).toContain(".toLowerCase()");
    expect(matchedCompetitorFunc).toContain("replace(/^www\\./");
    expect(matchedCompetitorFunc).toContain(".toLowerCase()");
    // Both use the same matching logic: exact or subdomain match
    expect(isOwnDomainFunc).toContain("normalized === ");
    expect(isOwnDomainFunc).toContain("normalized.endsWith(");
    expect(matchedCompetitorFunc).toContain("normalized === ");
    expect(matchedCompetitorFunc).toContain("normalized.endsWith(");
    // Competitor matcher searches the tracked competitors array
    expect(matchedCompetitorFunc).toContain("props.snapshot.competitors.find");
  });

  it("offers tracking an untracked domain straight from its row", () => {
    expect(source).toContain("track-competitor");
    expect(source).toContain("AGGREGATOR_DOMAIN_BLOCKLIST");
  });

  it("hands its own-domain matcher to the feature block", () => {
    const block = source.match(/<AppSerpFeatureBlock[\s\S]*?\/>/)?.[0];
    expect(block).toContain(':is-own-domain="isOwnDomain"');
  });

  it("keeps the not-ranking footer about organic rank", () => {
    const start = source.indexOf('v-else-if="snapshot.ownRank === null"');
    expect(start).toBeGreaterThan(-1);
    const footer = source.slice(start, source.indexOf("</span>", start));
    expect(footer).toContain("serp.detail.snapshot.ownNotRanking");
    expect(footer).toContain("serp.compareSites.inBlock");
    expect(footer).toMatch(
      /ownOnlyInBlock\s*\? \$t\("serp\.compareSites\.inBlock"\)\s*: positionUnknown\s*\? unknownRankText\(t, checkedDepth \?\? null\)\s*: \$t\("serp\.detail\.snapshot\.ownNotRanking"\)/,
    );
    // No number: a block spot must not read as a rank here.
    expect(footer).not.toMatch(/rank:|\.rank\b/);
  });

  it("says in the block only when classifyPresence finds no organic hit", () => {
    expect(source).toMatch(
      /classifyPresence\(\s*props\.snapshot\.ownRank,\s*findOwnBlockPosition\([\s\S]*?\) === "block"/,
    );
  });

  it("does not offer to track the own domain", () => {
    expect(source).toContain("!isOwnDomain(");
  });

  it("does not offer to track an already-tracked competitor", () => {
    expect(source).toContain("!isCompetitorDomain(");
  });
});

describe("SerpSnapshotList: SERP data", () => {
  it("shows the hit count, the Google check link and the conditional lines", () => {
    expect(source).toContain("snapshot.seResultsCount");
    expect(source).toContain("serp.detail.snapshot.totalHits");
    expect(source).toContain('v-if="snapshot.checkUrl"');
    expect(source).toContain('target="_blank"');
    expect(source).toContain('rel="noopener noreferrer"');
    expect(source).toContain('v-if="snapshot.spellCorrection"');
    expect(source).toContain('v-if="snapshot.restoredFromWeb"');
    expect(source).toContain("snapshot.refinementChips");
  });

  it("states the local pack above the list and expands the existing block", () => {
    expect(source).toContain("summarizeLocalPack");
    expect(source).toContain("localPackSentence");
    expect(source).toContain("showLocalPack");
    expect(source).toContain("localPackOpen");
    expect(source.indexOf("localPack.head")).toBeLessThan(
      source.indexOf("<ol"),
    );
  });

  it("puts the ads block above or below the list by where the ads sit", () => {
    expect(source).toContain('<AppSerpAdsBlock v-if="adsTop"');
    expect(source).toContain('<AppSerpAdsBlock v-if="adsBottom"');
    expect(source.indexOf('v-if="adsTop"')).toBeLessThan(source.indexOf("<ol"));
    expect(source.indexOf('v-if="adsBottom"')).toBeGreaterThan(
      source.indexOf("</ol>"),
    );
  });

  it("replaces the ai_overview and paid feature rows with their own blocks", () => {
    expect(source).toContain('item.type !== "ai_overview"');
    expect(source).toContain('item.type !== "paid"');
    expect(source).toContain("<AppSerpAiOverviewBlock");
    expect(source).toContain(':days="aiOverviewDays"');
  });

  it("highlights own-profile rows like own-domain rows and collapses own hits into one chip", () => {
    expect(source).toContain("function isOwnRow");
    expect(source).toContain("item.ownProfile");
    expect(source).toContain("ownHitLabels");
    expect(source).toContain("serp.detail.snapshot.ownHits");
    expect(source).toContain("data-own-hits");
  });

  it("shows the page place under the rank in a column wide enough for it", () => {
    expect(source).toContain("serp.detail.snapshot.pagePlace");
    expect(source).toContain("typeof row.item.rankAbsolute === 'number'");
    expect(source).toContain("w-[58px]");
  });

  it("does not offer own profiles as competitors", () => {
    expect(source).toContain("!row.item.ownProfile");
  });
});
