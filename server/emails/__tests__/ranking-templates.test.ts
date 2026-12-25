import mjml2html from "mjml";
import { describe, expect, it } from "vitest";

import {
  rankingAlert,
  rankingAlertSubject,
  type RankingAlertProps,
} from "#server/emails/templates/rankingAlert";
import {
  rankingSummary,
  rankingSummarySubject,
  type RankingSummaryProps,
} from "#server/emails/templates/rankingSummary";
import { footNote } from "#server/emails/templates/ranking-parts";
import { summarizeWeek } from "#server/services/notifications/summary-rules";
import {
  SCENARIO_DEPTH,
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

/**
 * These two templates hand-write far more markup than the transactional ones
 * — tables inside <mj-text>, per-cell inline styles, a two-by-two stat grid.
 * A typo there does not throw, it renders a broken email, so every case here
 * compiles the MJML and asserts on the HTML that comes out.
 */
async function render(source: string) {
  const result = await mjml2html(source, { validationLevel: "strict" });
  expect(result.errors ?? []).toEqual([]);
  return result.html;
}

const keyword = (
  name: string,
  position: number | null,
  previousPosition: number | null,
  searchVolume: number | null = 2400,
) => ({
  keyword: name,
  position,
  previousPosition,
  change:
    position !== null && previousPosition !== null
      ? previousPosition - position
      : null,
  searchVolume,
});

const summaryProps: RankingSummaryProps = {
  projectName: "meinshop.de",
  weekNumber: 36,
  periodStart: "2026-08-31",
  periodEnd: "2026-09-06",
  link: "https://aio.rankheld.de/project/proj_1/serp-tracking/rankings",
  reportSettingsLink:
    "https://aio.rankheld.de/project/proj_1/settings/project?section=weekly-report",
  serp: {
    trackedCount: 312,
    visibility: 42.8,
    visibilityDelta: 1.9,
    avgPosition: 14.2,
    avgPositionDelta: -0.8,
    top10: 87,
    top10Delta: 6,
    topRankings: [
      keyword("laufsocken merino", 1, 1, 320),
      keyword("wanderschuhe test 2026", 3, 11, 1900),
    ],
    winners: [keyword("laufschuhe damen sale", 6, 18)],
    losers: [keyword("laufschuhe herren", 17, 4, 5400)],
    enteredTop10: 6,
    enteredTop3: 1,
    leftTop10: 2,
    quiet: false,
    quietThreshold: 3,
  },
  gsc: {
    periodStart: "2026-08-28",
    periodEnd: "2026-09-03",
    clicks: 3412,
    clicksDelta: 12.4,
    impressions: 118940,
    impressionsDelta: 8.1,
    ctr: 0.0287,
    ctrDelta: 0.0011,
    position: 12.4,
    positionDelta: -0.8,
    topQueries: [
      {
        query: "laufschuhe herren",
        clicks: 842,
        ctr: 0.041,
        position: 6.2,
        positionDelta: 1.4,
      },
    ],
  },
};

describe("rankingSummary", () => {
  it.each([
    ["de", "Wochenbericht abschalten"],
    ["en", "Turn off the weekly report"],
  ] as const)(
    "links to the switch that turns it off (%s)",
    async (locale, label) => {
      const html = await render(rankingSummary({ ...summaryProps, locale }));
      const anchor = [...html.matchAll(/<a [^>]*>[^<]*<\/a>/g)]
        .map((match) => match[0])
        .find((tag) => tag.includes(label));
      expect(anchor).toContain(`href="${summaryProps.reportSettingsLink}"`);
    },
  );

  it("leaves a footnote without a link as it was, as the ranking alert uses it", () => {
    const plain = footNote("Why & how");
    expect(plain).toMatch(
      /<mj-text font-size="12px" line-height="1\.55" color="[^"]+">\n {10}Why &amp; how\n {8}<\/mj-text>$/,
    );
    expect(plain).not.toContain("<a ");
  });

  /* RANKH-148: the scenario every reader shares, a week apart. */
  const scenarioSerp = summarizeWeek(
    SCENARIO_KEYWORDS.map((entry) => ({
      keyword: entry.keyword,
      position: entry.after,
      previousPosition: entry.before,
      change:
        entry.before !== null && entry.after !== null
          ? entry.before - entry.after
          : null,
      searchVolume: 1000,
      measuredCurrent: true,
      measuredPrevious: true,
      depth: SCENARIO_DEPTH,
      previousDepth: SCENARIO_DEPTH,
    })),
  );

  it("lists keywords that left or entered the list among the losses and gains", () => {
    expect(scenarioSerp.losers.map((row) => row.keyword)).toEqual(
      SCENARIO_EXPECTED.losers,
    );
    expect(scenarioSerp.winners.map((row) => row.keyword)).toEqual(
      SCENARIO_EXPECTED.winners,
    );
    /* No made-up difference. */
    expect(scenarioSerp.losers[0]).toMatchObject({
      change: null,
      movement: { kind: "left", from: 4, depth: 30 },
    });
    /* "Top 10 verlassen" is counted as before. */
    expect(scenarioSerp.leftTop10).toBe(2);
  });

  it.each([
    [
      "de",
      "Größte Gewinner",
      "Größte Verluste",
      "Top 10 verlassen",
      "Position",
    ],
    ["en", "Biggest gains", "Biggest losses", "left top 10", "Position"],
  ] as const)(
    "names the old and the new place of every gain and loss (%s)",
    async (locale, gains, losses, leftTop10, position) => {
      const html = await render(
        rankingSummary({ ...summaryProps, locale, serp: scenarioSerp }),
      );
      const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const between = (from: string, to: string) =>
        text.slice(text.indexOf(from), text.indexOf(to));
      const gainsBlock = between(gains, losses);
      const lossesBlock = between(losses, leftTop10);

      /* "4 → 30+" at the depth of the measurement, no word, no made-up number. */
      expect(lossesBlock).toContain("zahnarzt jena 4 → 30+ 1");
      expect(lossesBlock).toContain("zahnarzt erfurt 29 → 30+ 1");
      expect(lossesBlock).toContain("zahnarzt weimar 5 → 25 1");
      expect(gainsBlock).toContain("zahnarzt gera 30+ → 4 1");
      /* Every row names both places, so the position column goes. */
      expect(gainsBlock).not.toContain(position);
      expect(lossesBlock).not.toContain(position);
      /* Order and "Top 10 verlassen" as before. */
      const order = SCENARIO_EXPECTED.losers.map((name) =>
        lossesBlock.indexOf(name),
      );
      expect(order.every((index) => index >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(text).toContain(`${leftTop10} 2`);
    },
  );

  it.each(["de", "en"] as const)(
    "writes a keyword that entered the list as '30+ → 4' in the top rankings (%s)",
    async (locale) => {
      const html = await render(
        rankingSummary({ ...summaryProps, locale, serp: scenarioSerp }),
      );
      const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const top = text.slice(
        text.indexOf(locale === "de" ? "Top-Rankings" : "Top rankings"),
        text.indexOf(locale === "de" ? "Größte Gewinner" : "Biggest gains"),
      );
      expect(top).toContain("Position");
      expect(top).toContain("zahnarzt gera 30+ → 4 4");
      /* A plain difference stays one. */
      expect(top).toContain("zahnarzt suhl ±0 12");
      expect(top).toContain("zahnarzt weimar −20 25");
    },
  );

  it("keeps '—' in the top rankings for a first measurement", async () => {
    const serp = summarizeWeek([
      {
        keyword: "zahnarzt neu",
        position: 3,
        previousPosition: null,
        change: null,
        searchVolume: 10,
        measuredCurrent: true,
        measuredPrevious: false,
        depth: 30,
        previousDepth: null,
      },
    ]);
    expect(serp.topRankings[0]!.movement).toBeNull();
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "de", serp }),
    );
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("zahnarzt neu — 3");
    expect(text).not.toContain("→");
  });

  it("keeps the position column when a row has no old place", async () => {
    const html = await render(
      rankingSummary({
        ...summaryProps,
        locale: "de",
        serp: {
          ...summaryProps.serp,
          winners: [
            keyword("laufschuhe damen sale", 6, 18),
            keyword("laufschuhe kinder", 9, null),
          ],
        },
      }),
    );
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const gains = text.slice(
      text.indexOf("Größte Gewinner"),
      text.indexOf("Größte Verluste"),
    );
    expect(gains).toContain("Position");
    expect(gains).toContain("laufschuhe damen sale +12 6");
    expect(gains).toContain("laufschuhe kinder — 9");
  });

  it.each([
    ["de", "42,8 %", "+1,9 Punkte"],
    ["en", "42.8%", "+1.9 points"],
  ] as const)(
    "writes the visibility as a percentage and its change in points (%s)",
    async (locale, value, delta) => {
      const html = await render(rankingSummary({ ...summaryProps, locale }));
      const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      expect(text).toContain(`${value} ${delta}`);
      expect(text).not.toMatch(/Ø der Woche|week's average/);
    },
  );

  it("writes a one-point change in the singular", () => {
    expect(
      rankingSummarySubject(
        {
          ...summaryProps,
          serp: { ...summaryProps.serp, visibilityDelta: -1 },
        },
        "de",
      ),
    ).toBe("Wochenbericht meinshop.de: Sichtbarkeit −1 Punkt");
  });

  it("lays the keyword tables out so that a keyword breaks between words", async () => {
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "de", serp: scenarioSerp }),
    );
    /* Fixed layout: the keyword column takes what the others leave. */
    expect(html).toContain("table-layout:fixed");
    /* MJML's block sets word-break:break-word; the keyword cell undoes it. */
    expect(html).toMatch(
      /<td align="left" style="[^"]*word-break:normal;overflow-wrap:break-word/,
    );
    /* The volume only on a screen wider than 480px: hidden inline, shown by
       the media query, so a client without media queries leaves it out. */
    expect(html).toMatch(
      /@media only screen and \(min-width: ?481px\) ?\{\s*\.rh-desk \{ display: table-cell !important; \}/,
    );
    expect(html).toMatch(
      /<th class="rh-desk"[^>]*style="[^"]*display:none"[^>]*>Volumen<\/th>/,
    );
  });

  it("compiles to valid email HTML", async () => {
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "de" }),
    );

    expect(html).toContain("Rankings 31.08.2026 – 06.09.2026");
    expect(html).toContain("laufschuhe damen sale");
    expect(html).toContain("Top-Rankings");
  });

  it("prints the Search Console period it actually covers, not the report week", async () => {
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "de" }),
    );

    // The GSC block ends three days before the report week — that difference
    // is the point of printing the range at all.
    expect(html).toContain("28.08.2026 – 03.09.2026");
  });

  it("renders average position as an improvement, never as a bare minus", async () => {
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "de" }),
    );

    expect(html).toContain("0,8 besser");
    expect(html).not.toContain("−0,8<");
  });

  it("shows the top rankings in a quiet week and drops the movement blocks", async () => {
    const html = await render(
      rankingSummary({
        ...summaryProps,
        locale: "de",
        serp: { ...summaryProps.serp, quiet: true },
      }),
    );

    expect(html).toContain("Ruhige Woche");
    expect(html).toContain("Top-Rankings");
    expect(html).toContain("wanderschuhe test 2026");
    expect(html).not.toContain("Größte Gewinner");
  });

  it("drops the whole Search Console block for a project without GSC data", async () => {
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "de", gsc: null }),
    );

    expect(html).not.toContain("Search Console");
    expect(html).toContain("Top-Rankings");
  });

  it("renders English without leaking German labels", async () => {
    const html = await render(
      rankingSummary({ ...summaryProps, locale: "en" }),
    );

    expect(html).toContain("Top rankings");
    expect(html).not.toContain("Größte");
  });

  describe("first this week", () => {
    const first = {
      fix: { key: "fix-http-errors" as const, count: 3, clicksAtStake: 120 },
      cards: [
        {
          url: "https://meinshop.de/a",
          possibleClicks: 14,
          step: "shorten-title" as const,
        },
        { url: "https://meinshop.de/b", possibleClicks: 0, step: null },
      ],
      link: "https://aio.rankheld.de/project/proj_1/recommendations",
    };

    it("renders the fix row, the cards and the link in German", async () => {
      const html = await render(
        rankingSummary({ ...summaryProps, locale: "de", firstThisWeek: first }),
      );

      expect(html).toContain("Diese Woche zuerst");
      expect(html).toContain("Seiten mit HTTP-Fehler: 3");
      expect(html).toContain("120 Klicks in 28 Tagen betroffen");
      expect(html).toContain("https://meinshop.de/a");
      expect(html).toContain("Erster Schritt: Title kürzen");
      expect(html).toContain("Alle Maßnahmen ansehen");
      expect(html).toContain("/project/proj_1/recommendations");
    });

    it("renders English without German labels", async () => {
      const html = await render(
        rankingSummary({ ...summaryProps, locale: "en", firstThisWeek: first }),
      );

      expect(html).toContain("Do this first this week");
      expect(html).toContain("View all actions");
      expect(html).not.toContain("Diese Woche zuerst");
    });

    it("leaves the section out without data", async () => {
      for (const firstThisWeek of [
        undefined,
        null,
        { fix: null, cards: [], link: "l" },
      ]) {
        const html = await render(
          rankingSummary({ ...summaryProps, locale: "de", firstThisWeek }),
        );
        expect(html).not.toContain("Diese Woche zuerst");
        expect(html).not.toContain("Alle Maßnahmen ansehen");
      }
    });
  });

  it("puts the week's headline number in the subject", () => {
    expect(rankingSummarySubject(summaryProps, "de")).toBe(
      "Wochenbericht meinshop.de: Sichtbarkeit +1,9 Punkte",
    );
  });

  it("escapes a keyword that would otherwise close a tag", async () => {
    const html = await render(
      rankingSummary({
        ...summaryProps,
        locale: "de",
        serp: {
          ...summaryProps.serp,
          topRankings: [keyword("</td><script>x()</script>", 1, 1)],
        },
      }),
    );

    expect(html).not.toContain("<script>x()</script>");
    expect(html).toContain("&lt;/td&gt;");
  });
});

const alertProps: RankingAlertProps = {
  projectName: "meinshop.de",
  timestamp: "06.09.26, 06:12",
  link: "https://aio.rankheld.de/project/proj_1/serp-tracking/rankings",
  threshold: 10,
  alerts: [
    {
      kind: "left_top10",
      keyword: "laufschuhe herren",
      previousPosition: 4,
      position: 17,
      searchVolume: 5400,
      measuredOn: "2026-09-06",
    },
    {
      kind: "overtaken",
      keyword: "outdoor jacke damen",
      previousPosition: 5,
      position: 6,
      searchVolume: 880,
      measuredOn: "2026-09-06",
      competitorDomain: "konkurrent.de",
      competitorPosition: 4,
    },
    {
      kind: "entered_top3",
      keyword: "wanderschuhe test 2026",
      previousPosition: 6,
      position: 3,
      searchVolume: null,
      measuredOn: "2026-09-06",
    },
  ],
};

describe("rankingAlert", () => {
  it("compiles to valid email HTML with one row per alert", async () => {
    const html = await render(rankingAlert({ ...alertProps, locale: "de" }));

    expect(html).toContain("3 Veränderungen bei meinshop.de");
    expect(html).toContain("Top 10 verlassen");
    expect(html).toContain("Wettbewerber überholt");
    expect(html).toContain("konkurrent.de steht jetzt auf 4, du auf 6");
    expect(html).toContain("Neu in Top 3");
  });

  it("lists a keyword that moved and was overtaken once, with both labels", async () => {
    const html = await render(
      rankingAlert({
        ...alertProps,
        locale: "de",
        alerts: [
          {
            kind: "gain",
            keyword: "babybauch shooting jena",
            previousPosition: 46,
            position: 17,
            searchVolume: 20,
            measuredOn: "2026-12-08",
            competitorDomain: "augenwerke-fotografie.de",
            competitorPosition: 1,
          },
        ],
      }),
    );

    // The subject repeats the keyword in <title> and the preview text; the
    // rows are what must not.
    expect(html.split(">babybauch shooting jena</div>")).toHaveLength(2);
    expect(html).toContain("Starker Anstieg");
    expect(html).toContain("Wettbewerber überholt");
    expect(html).toContain(
      "augenwerke-fotografie.de steht jetzt auf 1, du auf 17 · 20 Suchanfragen/Monat · Messung vom 08.12.2026",
    );
  });

  it("says '1 weitere Veränderung' in the subject, not '1 weitere Veränderungen'", () => {
    expect(
      rankingAlertSubject(
        { ...alertProps, alerts: alertProps.alerts.slice(0, 2) },
        "de",
      ),
    ).toBe("meinshop.de: laufschuhe herren 4 → 17 · 1 weitere Veränderung");
  });

  it("prints a bare position instead of '13 → 13' when only the competitor moved", async () => {
    const html = await render(
      rankingAlert({
        ...alertProps,
        locale: "de",
        alerts: [
          {
            kind: "overtaken",
            keyword: "babybauchbilder jena",
            previousPosition: 13,
            position: 13,
            searchVolume: null,
            measuredOn: "2026-09-06",
            competitorDomain: "konkurrent.de",
            competitorPosition: 5,
          },
        ],
      }),
    );

    expect(html).not.toContain("13 → 13");
    expect(html).toContain("konkurrent.de steht jetzt auf 5, du auf 13");
  });

  it("renders a lost keyword as a move into nothing", async () => {
    const html = await render(
      rankingAlert({
        ...alertProps,
        locale: "de",
        alerts: [
          {
            kind: "lost",
            keyword: "babybauchshooting jena",
            previousPosition: 7,
            position: null,
            searchVolume: 210,
            measuredOn: "2026-09-06",
          },
        ],
      }),
    );

    expect(html).toContain("Aus dem Ranking gefallen");
    expect(html).toContain("7 → —");
  });

  it("names the day of the measurement on every alert", async () => {
    const html = await render(
      rankingAlert({
        ...alertProps,
        locale: "de",
        alerts: [{ ...alertProps.alerts[0]!, measuredOn: "2026-09-02" }],
      }),
    );
    expect(html).toContain("5.400 Suchanfragen/Monat · Messung vom 02.09.2026");
  });

  it("names the day of the measurement in English, also on an overtake", async () => {
    const html = await render(
      rankingAlert({
        ...alertProps,
        locale: "en",
        alerts: [{ ...alertProps.alerts[1]!, measuredOn: "2026-09-02" }],
      }),
    );
    expect(html).toContain(
      "konkurrent.de now ranks 4, you rank 6 · measured on 02/09/2026",
    );
    expect(html).not.toContain("Messung");
  });

  it("says 'kein Suchvolumen' rather than an empty line", async () => {
    const html = await render(rankingAlert({ ...alertProps, locale: "de" }));
    expect(html).toContain("kein Suchvolumen hinterlegt");
  });

  it("uses the singular heading for a single alert", async () => {
    const html = await render(
      rankingAlert({
        ...alertProps,
        locale: "de",
        alerts: [alertProps.alerts[0]!],
      }),
    );
    expect(html).toContain("1 Veränderung bei meinshop.de");
  });

  it("names the worst alert in the subject and counts the rest", () => {
    expect(rankingAlertSubject(alertProps, "de")).toBe(
      "meinshop.de: laufschuhe herren 4 → 17 · 2 weitere Veränderungen",
    );
  });
});

describe("rankingAlert: re-entry and volatility", () => {
  // The mail that prompted this: positions 3, 6, 6, 6, 6, 7, 5, 13, 17, 9 over
  // the last ten measurements, in the top 10 until three days earlier.
  const reported: RankingAlertProps["alerts"][number] = {
    kind: "reentered_top10",
    keyword: "babybauch shooting jena",
    previousPosition: 17,
    position: 9,
    searchVolume: 20,
    measuredOn: "2026-12-15",
    volatility: { best: 3, worst: 17, unranked: false, measurements: 10 },
  };
  const calm = { ...reported, volatility: undefined };
  const only = (alert: typeof reported, locale: "de" | "en") =>
    render(rankingAlert({ ...alertProps, locale, alerts: [alert] }));

  it("renders the reported case with the label and the hint (de)", async () => {
    const html = await only(reported, "de");
    expect(html).toContain("Wieder in Top 10");
    expect(html).not.toContain("Neu in Top 10");
    expect(html).toContain(
      "Schwankt stark: Position 3 bis 17 in den letzten 10 Messungen",
    );
  });

  it("renders the reported case in English", async () => {
    const html = await only(reported, "en");
    expect(html).toContain("Back in top 10");
    expect(html).toContain(
      "Volatile: position 3 to 17 over the last 10 measurements",
    );
  });

  it("labels a return to the top 3", async () => {
    expect(
      await only({ ...calm, kind: "reentered_top3", position: 2 }, "de"),
    ).toContain("Wieder in Top 3");
    expect(
      await only({ ...calm, kind: "reentered_top3", position: 2 }, "en"),
    ).toContain("Back in top 3");
  });

  it("adds no hint and no extra line when the keyword is calm", async () => {
    const withHint = await only(reported, "de");
    const without = await only(calm, "de");
    expect(without).not.toContain("Schwankt");
    const lines = (html: string) => html.split("font-size:12px;color").length;
    expect(lines(withHint)).toBe(lines(without) + 1);
  });

  it("prints a single position when best and worst agree", async () => {
    const html = await only(
      {
        ...reported,
        volatility: { best: 9, worst: 9, unranked: true, measurements: 5 },
      },
      "de",
    );
    expect(html).toContain(
      "Schwankt stark: Position 9 und zeitweise nicht gefunden in den letzten 5 Messungen",
    );
  });

  it("names unranked days next to the range", async () => {
    const de = await only(
      {
        ...reported,
        volatility: { best: 9, worst: 12, unranked: true, measurements: 10 },
      },
      "de",
    );
    expect(de).toContain(
      "Schwankt stark: Position 9 bis 12 und zeitweise nicht gefunden in den letzten 10 Messungen",
    );
    const en = await only(
      {
        ...reported,
        volatility: { best: 9, worst: 12, unranked: true, measurements: 10 },
      },
      "en",
    );
    expect(en).toContain(
      "Volatile: position 9 to 12 and at times not found over the last 10 measurements",
    );
  });

  it("leaves the subject alone", () => {
    expect(
      rankingAlertSubject({ ...alertProps, alerts: [reported] }, "de"),
    ).toBe("meinshop.de: babybauch shooting jena 17 → 9");
  });
});
