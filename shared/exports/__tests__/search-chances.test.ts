import { describe, expect, it } from "vitest";

import { translator } from "../../utils/messages";
import { serializeTsv } from "../../utils/table-export";
import de from "../../../i18n/locales/de";

import {
  pageOpportunitiesTable,
  serpKeywordsTable,
  strikingDistanceTable,
} from "../search-chances";

const t = translator(de);

const lines = (tsv: string) => tsv.split("\n").map((line) => line.split("\t"));

describe("strikingDistanceTable", () => {
  it("words the value unit and leaves a missing value empty", () => {
    const row = {
      id: null,
      query: "fotostudio",
      impressions: 3200,
      clicks: 88,
      ctr: 2.75,
      position: 6.3,
      bestPage: { url: "https://example.com/preise/", impressions: 2890 },
      change: null,
      score: 94,
      demand: { raw: 3200, percentile: 0.97, weight: 0.5, points: 48.5 },
      value: {
        raw: 51,
        percentile: 0.94,
        weight: 0.3,
        points: 28.2,
        basis: "key_events" as const,
      },
      reachability: { raw: 0.86, percentile: 0.86, weight: 0.2, points: 17 },
      valueMissing: false,
      valueMissingReason: null,
      serp: {
        desktop: {
          trackedKeywordId: "tk1",
          position: 5,
          previousPosition: 6,
          change: 1,
          pending: false,
        },
        mobile: null,
        searchVolume: 2400,
        rankingUrl: "https://example.com/preise/",
        fetchFrequency: "high" as const,
        lastMeasuredAt: null,
      },
    };
    const table = strikingDistanceTable(t);
    const [header, first, second] = lines(
      serializeTsv(
        table.columns,
        [
          row,
          {
            ...row,
            bestPage: null,
            value: { ...row.value, raw: null },
          },
        ],
        (key) => t(key),
      ),
    );

    expect(header).toEqual([
      "Suchanfrage",
      "Score",
      "Impressionen",
      "Klicks",
      "CTR (%)",
      "Ø Position",
      "Trend zur Vorperiode",
      "Beste Seite",
      "Wert",
      "Einheit des Werts",
      "Position Desktop",
      "Position Mobil",
    ]);
    expect(first).toEqual([
      "fotostudio",
      "94",
      "3200",
      "88",
      "2.75",
      "6.3",
      "",
      "https://example.com/preise/",
      "51",
      "Schlüsselereignisse",
      "5",
      "",
    ]);
    expect(second!.slice(7)).toEqual(["", "", "", "5", ""]);
  });
});

describe("pageOpportunitiesTable", () => {
  it("lists one page with its parts and the top query", () => {
    const table = pageOpportunitiesTable(t, "engagement_rate");
    const [header, first] = lines(
      serializeTsv(
        table.columns,
        [
          {
            pageUrl: "https://example.com/preise/",
            pageCuid: null,
            pageTitle: "Preise",
            score: 86,
            demand: {
              raw: 12400,
              percentile: 0.91,
              weight: 0.5,
              candidateQueries: 14,
            },
            value: { raw: 0.62, percentile: 0.78, weight: 0.3 },
            reachability: {
              raw: 0.87,
              percentile: 0.85,
              weight: 0.2,
              avgPosition: 6.2,
            },
            valueMissing: false,
            valueMissingReason: null,
            topQueries: [
              {
                query: "fotograf preise",
                impressions: 2300,
                clicks: 20,
                position: 4.6,
              },
            ],
          },
        ],
        (key) => t(key),
      ),
    );

    expect(header![5]).toBe("Wert");
    expect(first).toEqual([
      "https://example.com/preise/",
      "Preise",
      "86",
      "12400",
      "14",
      "0.62",
      "Engagement-Rate",
      "6.2",
      "fotograf preise",
    ]);
  });
});

describe("serpKeywordsTable", () => {
  it("lists a tracked keyword with both devices and leaves an untracked one empty", () => {
    const table = serpKeywordsTable(t);
    const device = (position: number) => ({
      trackedKeywordId: "tk",
      position,
      previousPosition: null,
      change: null,
      pending: false,
    });
    const part = { raw: null, percentile: null, weight: 0, points: 0 };
    const [header, first] = lines(
      serializeTsv(
        table.columns,
        [
          {
            key: "foto|2276|de",
            keyword: "foto jena",
            locationCode: 2276,
            languageCode: "de",
            locationName: "Jena",
            groupId: null,
            groupName: "Marke",
            desktop: device(5),
            mobile: null,
            searchVolume: 2400,
            bestPosition: 5,
            rankingUrl: "https://example.com/preise/",
            rankingPageId: null,
            fetchFrequency: "high" as const,
            lastMeasuredAt: null,
            trend: [],
            score: 96,
            demand: { ...part, raw: 2400 },
            value: { ...part, raw: 7, basis: "key_events" as const },
            reachability: { ...part, raw: 0.9 },
            valueMissing: false,
            valueMissingReason: null,
          },
        ],
        (key) => t(key),
      ),
    );

    expect(header).toEqual([
      "Keyword",
      "Score",
      "Volumen",
      "Position Desktop",
      "Position Mobil",
      "Ranking-URL",
      "Standort",
      "Gruppe",
      "Wert",
      "Einheit des Werts",
    ]);
    expect(first).toEqual([
      "foto jena",
      "96",
      "2400",
      "5",
      "",
      "https://example.com/preise/",
      "Jena",
      "Marke",
      "7",
      "Schlüsselereignisse",
    ]);
  });
});
