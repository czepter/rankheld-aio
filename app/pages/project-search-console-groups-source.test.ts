/* The keyword group pages with a source switch: what they are wired to, and
   that a project without Bing keeps today's page. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const list = read("./project/[project]/search-console/groups/index.vue");
const detail = read("./project/[project]/search-console/groups/[groupId].vue");

describe.each([
  ["list", list],
  ["detail", detail],
])("keyword groups %s page", (_name, source) => {
  it("takes the source from the URL and shows the switch", () => {
    expect(source).toContain("useSearchPerformanceSource(projectId)");
    expect(source).toContain('<AppSourceSwitch v-model="source"');
  });

  it("asks Bing for the query groups only when the source includes Bing", () => {
    expect(source).toContain("/bing/groups?");
    expect(source).toContain("kind=query");
    expect(source).toContain("includeBing.value");
    expect(source).toContain("server: false");
  });

  it("falls back to the Google view with a notice when Bing fails", () => {
    expect(source).toContain("groupsView(");
    expect(source).toContain("bingNotice(");
    expect(source).toContain("searchPerformance.bingFailed");
  });

  it("shows the reconnect banner whatever the source is", () => {
    expect(source).toContain('v-if="needsReconnect"');
    expect(source).not.toContain("needsReconnect && includeBing");
  });

  it("keeps the Google request as it was", () => {
    expect(source).toContain("normalizeProjectPerformanceFilters");
    expect(source).not.toContain("/bing/overview");
  });
});

describe("list page", () => {
  it("joins Google groups and Bing rows on the group id, no summed column", () => {
    expect(list).toContain("mergeGroupRows(filteredGroups.value");
  });

  it("names the Bing weeks", () => {
    expect(list).toContain("searchPerformance.bingWeeks");
    expect(list).toContain("<RhChip>{{ weeksText }}</RhChip>");
  });

  it("keeps the suggestions Google-only", () => {
    expect(list).toContain('<template v-if="showsGoogle">');
  });
});

describe("detail page", () => {
  it("puts a Bing block next to the Google blocks", () => {
    expect(detail).toContain("&groupId=");
    expect(detail).toContain("bingGroupFacts(");
    expect(detail).toContain('v-if="showsBing && showsGoogle"');
  });

  it("hides the Google-only blocks when Bing alone is shown", () => {
    expect(detail).toContain('v-if="showsGoogle"');
    expect(detail).toContain('v-if="showsGoogle && topPages.length > 0"');
  });
});

describe("copy", () => {
  it("has the group keys in German and English", () => {
    for (const locale of [de, en]) {
      expect(locale.bing.groups.membersColumn).toBeTruthy();
      expect(locale.bing.groups.noNumbers).toBeTruthy();
      expect(locale.bing.groups.hidden.country).toBeTruthy();
      expect(locale.bing.groups.hidden.brand).toBeTruthy();
    }
  });
});
