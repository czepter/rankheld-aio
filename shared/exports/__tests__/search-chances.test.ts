import { describe, expect, it } from "vitest";

import { translator } from "../../utils/messages";
import { serializeTsv } from "../../utils/table-export";
import de from "../../../i18n/locales/de";

import {
  pageOpportunitiesTable,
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
    ]);
    expect(second!.slice(7)).toEqual(["", "", ""]);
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
