# SERP-Keyword-Detail: alle KPI-Tiles chartfähig — Implementierungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Alle neun KPI-Tiles der SERP-Keyword-Detailseite werden chart-selektierbar, mit derselben Interaktion, Akzentfarbe und Persistenz wie auf Query- und Page-Detail.

**Architecture:** Bucket-Aggregation, Achsen-Umkehr und Wertebereich werden von verstreuten Schlüsselvergleichen zu Pflicht-Eigenschaften im Metrik-Registry. Alle Zeitreihen — inklusive der 7-Tage-Rolling-Fenster hinter den Aggregat-Tiles — werden server-seitig in `getTrackedKeywordHistory` berechnet und über `RankHistoryPoint` ausgeliefert.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, TypeScript, Drizzle (Postgres/TimescaleDB), Vitest 4, vue-i18n.

**Spec:** `docs/superpowers/specs/2026-08-06-serp-keyword-kpi-chart-metrics-design.md`

## Global Constraints

- Keine DB-Enums. Enum-artige Werte leben als TS-Unions im Code, nie als `pgEnum`/`CREATE TYPE`.
- Kein Schema- oder Migrations-Änderungsbedarf in diesem Plan. Alle Daten existieren bereits.
- `null` bedeutet durchgehend „nicht gemessen", nie „null gemessen". Niemals `null` zu `0` coercen.
- Rolling-Fenster: fest **7 Tage**, kein Query-Parameter, keine UI-Einstellung.
- Test-Kommandos: `npm run test:unit` (alles), `npx vitest run --project unit <pfad>` (einzeln).
- Typecheck: `npm run typecheck`. Lint/Format: `npm run lint`.
- Prettier läuft in CI. Nach jeder Task-Implementierung `npm run lint` laufen lassen, bevor committet wird.
- Sprache im Produktcode: deutsche UI-Literale, englische Code-Kommentare und Commit-Messages.
- Branch: `feat/serp-ui-overhaul`. Feature → `dev` → `main`; niemals direkt nach `main`.

---

## Dateistruktur

| Datei                                                              | Verantwortung                                        | Tasks      |
| ------------------------------------------------------------------ | ---------------------------------------------------- | ---------- |
| `shared/utils/project-performance-chart.ts`                        | Metrik-Registry, Bucket-Aggregation, Chart-Geometrie | 1, 2, 3, 6 |
| `app/utils/project-performance-chart.ts`                           | Re-Export-Shim für App-Code                          | 6          |
| `app/utils/__tests__/project-performance-chart.test.ts`            | Tests der Chart-Utils                                | 1, 2, 3, 6 |
| `app/components/app/PrototypeTrendChart.vue`                       | SVG-Rendering, Achsen, Band                          | 2, 7       |
| `shared/types/serp-rankings.ts`                                    | `RankHistoryPoint`                                   | 5          |
| `server/services/serp/ranking-shapes.ts`                           | reine Ableitungen über Rang-Arrays                   | 4, 5       |
| `server/services/serp/__tests__/rank-rolling.test.ts`              | Tests der Rolling-Funktionen                         | 4          |
| `server/services/serp/history.ts`                                  | Orchestrator: Rows laden, Felder füllen              | 5          |
| `server/services/serp/__tests__/history-series.test.ts`            | Tests der Serien-Ableitung                           | 5          |
| `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue` | Tiles, Chart-Verdrahtung, Persistenz                 | 8, 9       |
| `app/pages/project-serp-keyword-detail.test.ts`                    | Seiten-Tests (quelltextbasiert)                      | 8, 9       |
| `i18n/locales/de.ts`, `i18n/locales/en.ts`                         | Tile-Labels                                          | 8          |

Die Tasks 1-3 fassen geteilten Chart-Code an und wirken auf **alle** Seiten, die
`PrototypeTrendChart` benutzen (Projektübersicht, Query-Detail, Page-Detail, Gruppen-Seiten,
SERP-Rankings). Sie werden einzeln verifiziert, bevor SERP-spezifische Arbeit daraufsetzt.

---

### Task 1: Bucket-Aggregation ins Registry

**Files:**

- Modify: `shared/utils/project-performance-chart.ts` (Registry-Einträge, `TrendAccumulator`, `scalePerformanceTrend`, `additiveTrendMetrics` entfällt)
- Modify: `app/utils/__tests__/project-performance-chart.test.ts` (neuer `describe`-Block am Dateiende)
- Delete: `shared/utils/__tests__/scale-check.test.ts` (Wegwerf-Datei aus der Analyse)

**Interfaces:**

- Consumes: nichts aus früheren Tasks.
- Produces: `PerformanceMetricAggregation` (Typ-Union), Pflichtfeld `aggregation` auf jedem Registry-Eintrag. Task 6 legt neue Einträge an und muss dieses Feld setzen.

Der Kern: `scalePerformanceTrend` baut den Bucket-Punkt als frisches Objektliteral und überträgt
nur, was in einer Allowlist steht. `exactRank` steht in keiner und verschwindet deshalb bei
Wochen- und Monatsskala. Statt `exactRank` in die Allowlist nachzutragen — was den nächsten
Metrik-Autor genauso stolpern ließe — wird die Regel zur Pflicht-Eigenschaft jeder Metrik.

- [ ] **Step 1: Wegwerf-Testdatei aus der Analyse löschen**

```bash
git rm --cached shared/utils/__tests__/scale-check.test.ts 2>/dev/null || true
rm -f shared/utils/__tests__/scale-check.test.ts
```

Diese Datei ist untracked und stammt aus der Vorab-Analyse. Der Regressionstest in Step 2 ersetzt sie.

- [ ] **Step 2: Den fehlschlagenden Regressionstest schreiben**

Ans Ende von `app/utils/__tests__/project-performance-chart.test.ts` anfügen:

```ts
describe("project performance chart bucket aggregation", () => {
  it("keeps exactRank when grouping days into weeks and months", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", exactRank: 13 },
      { date: "2026-08-04", exactRank: 11 },
      { date: "2026-08-05", exactRank: 12 },
    ];

    expect(scalePerformanceTrend(trend, "week")[0]?.exactRank).toBe(12);
    expect(scalePerformanceTrend(trend, "month")[0]?.exactRank).toBe(12);
  });

  it("sums flow metrics and averages stock metrics over a bucket", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 2, newKeywords: 1 },
      { date: "2026-08-04", clicks: 3, newKeywords: 4 },
    ];

    const weekly = scalePerformanceTrend(trend, "week")[0];
    expect(weekly?.clicks).toBe(5);
    expect(weekly?.newKeywords).toBe(5);
  });

  it("keeps the impression-weighted rule for GSC position instead of a plain mean", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 0, impressions: 100, position: 10 },
      { date: "2026-08-04", clicks: 0, impressions: 1, position: 30 },
    ];

    // A plain mean would be 20. Weighted by impressions it is ~10.2.
    expect(scalePerformanceTrend(trend, "week")[0]?.position).toBe(10.2);
  });

  it("derives bucket CTR from summed clicks and impressions, never from averaged daily CTR", async () => {
    const { scalePerformanceTrend } =
      await import("../project-performance-chart");

    const trend = [
      { date: "2026-08-03", clicks: 1, impressions: 1, ctr: 1 },
      { date: "2026-08-04", clicks: 0, impressions: 9, ctr: 0 },
    ];

    // Averaging the daily CTRs would give 0.5. The real weekly CTR is 1/10.
    expect(scalePerformanceTrend(trend, "week")[0]?.ctr).toBeCloseTo(0.1, 10);
  });
});
```

- [ ] **Step 3: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts -t "bucket aggregation"`
Expected: FAIL — der erste Fall meldet `expected undefined to be 12`. Die drei anderen Fälle sollten bereits PASS sein (sie halten heutiges Verhalten fest).

- [ ] **Step 4: Aggregations-Typ und Registry-Feld einführen**

In `shared/utils/project-performance-chart.ts`, direkt **vor** `PERFORMANCE_CHART_METRICS`:

```ts
/**
 * How a metric collapses when days are grouped into weeks or months.
 *
 * The distinction that decides this: a STOCK is what was true on a day
 * (average it), a FLOW is what happened on a day (sum it), a STEP holds its
 * value until it changes (take the last one). Summing a stock claims 28
 * competitors where four stood on seven days; averaging a flow reports an
 * average day nobody asked about.
 *
 * `ctrRatio` and `impressionWeightedAvg` are not generic classes — each has
 * exactly one member, and both are named here rather than hidden as
 * exceptions in the grouper so that every metric declares its own rule.
 */
export type PerformanceMetricAggregation =
  "sum" | "avg" | "min" | "max" | "last" | "ctrRatio" | "impressionWeightedAvg";
```

Dann an **jeden** bestehenden Eintrag in `PERFORMANCE_CHART_METRICS` ein `aggregation`-Feld
anfügen, nach diesem Schlüssel — die Werte bilden exakt das heutige Verhalten ab:

| `key`             | `aggregation`           | heutige Quelle                           |
| ----------------- | ----------------------- | ---------------------------------------- |
| `clicks`          | `sum`                   | `group.clicks += clicks`                 |
| `impressions`     | `sum`                   | `group.impressions += impressions`       |
| `ctr`             | `ctrRatio`              | `ctrSourceClicks / ctrSourceImpressions` |
| `position`        | `impressionWeightedAvg` | `positionTotal / positionWeight`         |
| `queries`         | `sum`                   | `additiveTrendMetrics`                   |
| `queriesTop1`     | `sum`                   | `additiveTrendMetrics`                   |
| `queriesTop3`     | `sum`                   | `additiveTrendMetrics`                   |
| `queriesTop10`    | `sum`                   | `additiveTrendMetrics`                   |
| `rankingCount`    | `sum`                   | `additiveTrendMetrics`                   |
| `keywordsTop1`    | `sum`                   | `additiveTrendMetrics`                   |
| `keywordsTop3`    | `sum`                   | `additiveTrendMetrics`                   |
| `keywordsTop10`   | `sum`                   | `additiveTrendMetrics`                   |
| `pagesTop3`       | `sum`                   | `additiveTrendMetrics`                   |
| `pagesTop10`      | `sum`                   | `additiveTrendMetrics`                   |
| `visibilityScore` | `avg`                   | `visibilityTotal / visibilityWeight`     |
| `newKeywords`     | `sum`                   | `additiveTrendMetrics`                   |
| `newPages`        | `sum`                   | `additiveTrendMetrics`                   |
| `exactRank`       | `avg`                   | **fehlte bisher — das ist der Defekt**   |

Ein Eintrag sieht danach so aus:

```ts
  {
    key: "exactRank",
    label: "Exakter Rang",
    chartLabel: "Rang",
    color: "#0f9d8c",
    chartType: "line",
    aggregation: "avg",
  },
```

- [ ] **Step 5: `scalePerformanceTrend` auf die Registry-Regel umstellen**

`additiveTrendMetrics` (Zeile ~496-509) und den alten `TrendAccumulator`-Typ ersetzen durch:

```ts
type MetricAccumulator = {
  sum: number;
  count: number;
  min: number;
  max: number;
  lastDate: string;
  lastValue: number;
};

type TrendAccumulator = {
  date: string;
  metrics: Map<PerformanceChartMetric, MetricAccumulator>;
  positionTotal: number;
  positionWeight: number;
};

/** Reads a metric's raw field off a trend point. Unlike
 * getPerformanceTrendMetricValue this does NOT scale CTR to percent and does
 * NOT fall back to clicks for unknown keys — grouping must accumulate the
 * stored value, not the display value. */
function rawTrendValue(
  point: PerformanceTrendPoint,
  metric: PerformanceChartMetric,
) {
  return finiteOrNull((point as Record<string, unknown>)[metric]);
}
```

Und `scalePerformanceTrend` selbst:

```ts
export function scalePerformanceTrend(
  trend: readonly PerformanceTrendPoint[],
  scale: PerformanceChartScale,
): PerformanceTrendPoint[] {
  if (scale === "day") return [...trend];

  const groups = new Map<string, TrendAccumulator>();

  for (const point of trend) {
    if (!validChartDate(point.date)) continue;

    const date = resolvePerformanceChartScaleDate(point.date, scale);
    let group = groups.get(date);
    if (!group) {
      group = { date, metrics: new Map(), positionTotal: 0, positionWeight: 0 };
      groups.set(date, group);
    }

    for (const metric of PERFORMANCE_CHART_METRICS) {
      const value = rawTrendValue(point, metric.key);
      if (value === null) continue;

      const accumulator = group.metrics.get(metric.key);
      if (!accumulator) {
        group.metrics.set(metric.key, {
          sum: value,
          count: 1,
          min: value,
          max: value,
          lastDate: point.date,
          lastValue: value,
        });
        continue;
      }

      accumulator.sum += value;
      accumulator.count += 1;
      if (value < accumulator.min) accumulator.min = value;
      if (value > accumulator.max) accumulator.max = value;
      // Compare dates rather than trusting input order: `last` must mean the
      // latest day in the bucket, not the last array entry.
      if (point.date >= accumulator.lastDate) {
        accumulator.lastDate = point.date;
        accumulator.lastValue = value;
      }
    }

    if (typeof point.position === "number" && Number.isFinite(point.position)) {
      const weight = Math.max(finiteOrNull(point.impressions) ?? 0, 1);
      group.positionTotal += point.position * weight;
      group.positionWeight += weight;
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((group) => {
      // clicks is still emitted unconditionally, matching today's behaviour
      // where the accumulator started at 0. Task 3 removes this carve-out
      // together with the required-number type.
      const point: PerformanceTrendPoint = {
        date: group.date,
        clicks: group.metrics.get("clicks")?.sum ?? 0,
      };

      for (const metric of PERFORMANCE_CHART_METRICS) {
        if (metric.key === "clicks") continue;

        const accumulator = group.metrics.get(metric.key);

        if (metric.aggregation === "ctrRatio") {
          const impressions = group.metrics.get("impressions")?.sum ?? 0;
          if (impressions > 0) point.ctr = point.clicks! / impressions;
          continue;
        }

        if (metric.aggregation === "impressionWeightedAvg") {
          if (group.positionWeight > 0) {
            point.position =
              Math.round((group.positionTotal / group.positionWeight) * 10) /
              10;
          }
          continue;
        }

        if (!accumulator) continue;

        let value: number;
        if (metric.aggregation === "sum") value = accumulator.sum;
        else if (metric.aggregation === "min") value = accumulator.min;
        else if (metric.aggregation === "max") value = accumulator.max;
        else if (metric.aggregation === "last") value = accumulator.lastValue;
        else
          value = Math.round((accumulator.sum / accumulator.count) * 10) / 10;

        (point as Record<string, number>)[metric.key] = value;
      }

      return point;
    });
}
```

Zwei Verhaltensdetails, die exakt so bleiben müssen: `impressions` wird nur gesetzt, wenn ein
Punkt im Bucket sie hatte (heute über `if (group.ctrSourceImpressions > 0 || group.impressions > 0)`
— im neuen Code über `if (!accumulator) continue`), und Mittelwerte werden auf eine
Nachkommastelle gerundet, Summen und Extremwerte nicht.

- [ ] **Step 6: Tests laufen lassen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts`
Expected: PASS, alle Fälle inklusive der vier neuen.

- [ ] **Step 7: Volle Unit-Suite und Typecheck**

Run: `npm run test:unit && npm run typecheck`
Expected: keine neuen Fehler. Diese Änderung berührt jede Seite mit `PrototypeTrendChart`.

- [ ] **Step 8: Lint und Commit**

```bash
npm run lint
git add shared/utils/project-performance-chart.ts app/utils/__tests__/project-performance-chart.test.ts
git rm -q --ignore-unmatch shared/utils/__tests__/scale-check.test.ts
git commit -m "fix(chart): make bucket aggregation a required metric property

scalePerformanceTrend rebuilt the bucket point as a fresh literal and copied
only an allowlist of metrics, so exactRank silently vanished at week and month
scale — the keyword detail chart went empty whenever the user picked anything
other than daily.

Every metric now declares its own aggregation rule, so a metric without one is
a type error instead of a series that disappears. Existing metrics keep their
exact behaviour: sums stay sums, GSC position stays impression-weighted, CTR
still derives from summed clicks and impressions rather than averaged daily
ratios."
```

---

### Task 2: Achsen-Umkehr und Wertebereich ins Registry

**Files:**

- Modify: `shared/utils/project-performance-chart.ts` (Registry: `inverted`, `domain`)
- Modify: `app/components/app/PrototypeTrendChart.vue:255-257`
- Modify: `app/utils/__tests__/project-performance-chart.test.ts`

**Interfaces:**

- Consumes: `PerformanceMetricAggregation` und das erweiterte Registry aus Task 1.
- Produces: optionale Felder `inverted?: boolean` und `domain?: { min: number; max: number }` auf Registry-Einträgen. Tasks 6 und 7 setzen sie für rangartige Metriken und das Band.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

Im `describe`-Block „project performance chart bucket aggregation" ergänzen:

```ts
it("declares axis inversion and fixed domain on the metric itself", async () => {
  const { getPerformanceMetricDefinition } =
    await import("../project-performance-chart");

  const exactRank = getPerformanceMetricDefinition("exactRank");
  expect(exactRank.inverted).toBe(true);
  expect(exactRank.domain).toEqual({ min: 1, max: 100 });

  const position = getPerformanceMetricDefinition("position");
  expect(position.inverted).toBe(true);
  expect(position.domain).toBeUndefined();

  const clicks = getPerformanceMetricDefinition("clicks");
  expect(clicks.inverted).toBeUndefined();
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts -t "axis inversion"`
Expected: FAIL mit `expected undefined to be true`.

- [ ] **Step 3: Registry-Felder ergänzen**

`exactRank`:

```ts
  {
    key: "exactRank",
    label: "Exakter Rang",
    chartLabel: "Rang",
    color: "#0f9d8c",
    chartType: "line",
    aggregation: "avg",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
```

`position`:

```ts
  {
    key: "position",
    label: "Ø Position",
    chartLabel: "Position",
    color: "#f29900",
    chartType: "line",
    aggregation: "impressionWeightedAvg",
    inverted: true,
  },
```

Alle übrigen Einträge bleiben unverändert.

- [ ] **Step 4: `PrototypeTrendChart` auf das Registry umstellen**

In `app/components/app/PrototypeTrendChart.vue`, im `series`-computed, Zeilen 255-257 ersetzen:

```ts
const inverted = metric.inverted === true;
const fixedDomain = metric.domain
  ? { minValue: metric.domain.min, maxValue: metric.domain.max }
  : {};
```

Sonst nichts ändern — `inverted` und `...fixedDomain` werden an denselben fünf Stellen
weiterverwendet wie bisher.

- [ ] **Step 5: Tests laufen lassen**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS ohne neue Fehler.

- [ ] **Step 6: Lint und Commit**

```bash
npm run lint
git add shared/utils/project-performance-chart.ts app/components/app/PrototypeTrendChart.vue app/utils/__tests__/project-performance-chart.test.ts
git commit -m "refactor(chart): move axis inversion and domain into the metric registry

The chart decided both by comparing keys: inverted was 'position or
exactRank', the fixed 1-100 domain was 'exactRank'. With five rank-like
metrics arriving, that chain stops scaling.

The fixed domain matters beyond tidiness: buildPerformanceChartPointCoordinates
otherwise derives the range from each series' own values, so two rank series
would be normalised independently and could not be read against each other."
```

---

### Task 3: `clicks` als optionales Feld

**Files:**

- Modify: `shared/utils/project-performance-chart.ts` (`PerformanceTrendPoint.clicks`, `alignPerformanceTrendToDateRange`, `scalePerformanceTrend`-Carve-out)
- Modify: `app/pages/project/[project]/search-console/groups/[groupId].vue:247`
- Modify: `app/pages/project/[project]/search-console/keywords/[query].vue:450`
- Modify: `app/pages/project/[project]/onpage/pages/groups/[groupId].vue:252`
- Modify: `app/utils/__tests__/project-performance-chart.test.ts`

**Interfaces:**

- Consumes: `scalePerformanceTrend` aus Task 1.
- Produces: `PerformanceTrendPoint.clicks?: number`. Task 5 und 8 verlassen sich darauf, dass ein Punkt ohne GSC-Daten das Feld weglassen darf.

Der Grund, warum die GSC-Klicks auf der Keyword-Detailseite heute verworfen werden:
`RankHistoryPoint.gscClicks` ist `number | null`, `PerformanceTrendPoint.clicks` ist ein
Pflicht-`number`. Zur Laufzeit ist der Code längst tolerant (`finiteOrNull(point.clicks)`,
`Number(point.clicks ?? 0)`) — nur der Typ verlangt eine Zahl, die es nicht gibt.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

Im `describe`-Block „project performance chart bucket aggregation" ergänzen:

```ts
it("tolerates trend points that carry no clicks field at all", async () => {
  const { scalePerformanceTrend, summarizePerformanceTrendMetrics } =
    await import("../project-performance-chart");

  const trend = [
    { date: "2026-08-03", exactRank: 13 },
    { date: "2026-08-04", exactRank: 11 },
  ];

  expect(scalePerformanceTrend(trend, "week")[0]?.clicks).toBeUndefined();
  expect(summarizePerformanceTrendMetrics(trend).clicks).toBe(0);
});

it("does not invent a zero-click bucket when padding a range", async () => {
  const { alignPerformanceTrendToDateRange } =
    await import("../project-performance-chart");

  const padded = alignPerformanceTrendToDateRange(
    [{ date: "2026-08-03", exactRank: 13 }],
    { start: "2026-08-03", end: "2026-08-04" },
    "day",
  );

  expect(padded).toHaveLength(2);
  expect(padded[1]?.clicks).toBeUndefined();
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts -t "clicks"`
Expected: FAIL — `expected 0 to be undefined` in beiden Fällen.

- [ ] **Step 3: Typ lockern und die beiden Nullen entfernen**

In `shared/utils/project-performance-chart.ts`:

```ts
export type PerformanceTrendPoint = {
  date: string;
  /** Absent when the source has no GSC data for this point. Never 0 as a
   * stand-in — a zero-click day and a day without GSC coverage are different
   * facts and must not draw the same line. */
  clicks?: number;
  impressions?: number;
  // ... rest unverändert
};
```

In `scalePerformanceTrend` den Carve-out aus Task 1 entfernen — `clicks` läuft jetzt durch die
generische Schleife wie jede andere Summe:

```ts
      const point: PerformanceTrendPoint = { date: group.date };

      for (const metric of PERFORMANCE_CHART_METRICS) {
        const accumulator = group.metrics.get(metric.key);

        if (metric.aggregation === "ctrRatio") {
          const clicks = group.metrics.get("clicks")?.sum ?? 0;
          const impressions = group.metrics.get("impressions")?.sum ?? 0;
          if (impressions > 0) point.ctr = clicks / impressions;
          continue;
        }
        // ... Rest unverändert, ohne das `if (metric.key === "clicks") continue;`
```

In `alignPerformanceTrendToDateRange` den Füllpunkt anpassen:

```ts
return [...buckets].sort().map((date) => byDate.get(date) ?? { date });
```

- [ ] **Step 4: Die drei rechnenden Konsumenten absichern**

`app/pages/project/[project]/search-console/groups/[groupId].vue:247`,
`app/pages/project/[project]/search-console/keywords/[query].vue:450` und
`app/pages/project/[project]/onpage/pages/groups/[groupId].vue:252` teilen dieselbe Form. In
allen dreien den Zähler absichern:

```ts
        ? (point.clicks ?? 0) / point.impressions
```

Die exakte umgebende Zeile unterscheidet sich je Datei; nur `point.clicks` wird zu
`(point.clicks ?? 0)`. Alle übrigen Leser gehen bereits über `finiteOrNull` oder `?? 0`.

- [ ] **Step 5: Tests, Typecheck**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS. Der Typecheck ist hier der eigentliche Test — er findet jeden Leser, der `clicks`
als sichere Zahl behandelt.

- [ ] **Step 6: Lint und Commit**

```bash
npm run lint
git add shared/utils/project-performance-chart.ts "app/pages/project/[project]/search-console/groups/[groupId].vue" "app/pages/project/[project]/search-console/keywords/[query].vue" "app/pages/project/[project]/onpage/pages/groups/[groupId].vue" app/utils/__tests__/project-performance-chart.test.ts
git commit -m "refactor(chart): let a trend point omit clicks

PerformanceTrendPoint.clicks was a required number, which is why the SERP
keyword detail page hardcoded clicks: 0 and threw its real GSC clicks away:
RankHistoryPoint.gscClicks is number | null, and null must not become 0.

Runtime was already tolerant everywhere (finiteOrNull, ?? 0); only three call
sites divided by impressions and needed a guard. Range padding now emits a
bare date instead of a fabricated zero-click bucket."
```

---

### Task 4: Rolling-Fenster über Rang-Serien

**Files:**

- Modify: `server/services/serp/ranking-shapes.ts` (neue Exporte am Dateiende)
- Create: `server/services/serp/__tests__/rank-rolling.test.ts`

**Interfaces:**

- Consumes: nichts aus früheren Tasks.
- Produces:
  - `export const ROLLING_RANK_WINDOW_DAYS = 7`
  - `export type RollingRankWindow = { avg: number | null; best: number | null; worst: number | null; range: number | null }`
  - `export function rollingRankWindows(ranks: readonly (number | null)[], windowSize?: number): RollingRankWindow[]`

  Task 5 ruft `rollingRankWindows` auf und mappt das Ergebnis positionsgleich auf die Tagespunkte.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

Create `server/services/serp/__tests__/rank-rolling.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  ROLLING_RANK_WINDOW_DAYS,
  rollingRankWindows,
} from "#server/services/serp/ranking-shapes";

describe("rollingRankWindows", () => {
  it("defaults to a seven-day window", () => {
    expect(ROLLING_RANK_WINDOW_DAYS).toBe(7);
  });

  it("reports null until the window is full", () => {
    const windows = rollingRankWindows([5, 6, 7], 3);

    expect(windows[0]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
    expect(windows[1]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
    expect(windows[2]).toEqual({ avg: 6, best: 5, worst: 7, range: 2 });
  });

  it("slides the window forward one day at a time", () => {
    const windows = rollingRankWindows([10, 20, 30, 40], 2);

    expect(windows[1]).toEqual({ avg: 15, best: 10, worst: 20, range: 10 });
    expect(windows[2]).toEqual({ avg: 25, best: 20, worst: 30, range: 10 });
    expect(windows[3]).toEqual({ avg: 35, best: 30, worst: 40, range: 10 });
  });

  it("refuses to average a window with an unranked day in it", () => {
    // A null here means the domain was measured and did not rank. Averaging
    // over "the days we did rank" produces a number whose meaning changes
    // with how many days that was, so the whole window reports null.
    const windows = rollingRankWindows([5, null, 7, 8], 3);

    expect(windows[2]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
    expect(windows[3]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
  });

  it("reports a zero range for a rank that did not move", () => {
    expect(rollingRankWindows([4, 4, 4], 3)[2]).toEqual({
      avg: 4,
      best: 4,
      worst: 4,
      range: 0,
    });
  });

  it("rounds the average to one decimal", () => {
    expect(rollingRankWindows([1, 2, 2], 3)[2]?.avg).toBe(1.7);
  });

  it("returns one entry per input day, including for an empty input", () => {
    expect(rollingRankWindows([], 3)).toEqual([]);
    expect(rollingRankWindows([1, 2], 3)).toHaveLength(2);
  });
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit server/services/serp/__tests__/rank-rolling.test.ts`
Expected: FAIL mit „No 'rollingRankWindows' export is defined".

- [ ] **Step 3: Implementieren**

Ans Ende von `server/services/serp/ranking-shapes.ts`:

```ts
/** Days in the rolling window behind the aggregate KPI tiles. Fixed rather
 * than configurable: there is no UI that sets it, and a query parameter no
 * caller varies is contract weight for nothing. */
export const ROLLING_RANK_WINDOW_DAYS = 7;

export type RollingRankWindow = {
  avg: number | null;
  best: number | null;
  worst: number | null;
  range: number | null;
};

const EMPTY_WINDOW: RollingRankWindow = {
  avg: null,
  best: null,
  worst: null,
  range: null,
};

/**
 * Trailing rolling statistics over a rank series, one entry per input day.
 *
 * A window reports values only when it holds `windowSize` consecutive days
 * that all ranked. An incomplete window — too early in the range, or holding
 * a day where the domain did not rank at all — reports null across the board
 * rather than averaging over whatever happened to be there: a mean over four
 * days and a mean over seven are not the same measurement, and a chart cannot
 * tell them apart.
 */
export function rollingRankWindows(
  ranks: readonly (number | null)[],
  windowSize: number = ROLLING_RANK_WINDOW_DAYS,
): RollingRankWindow[] {
  return ranks.map((_, index) => {
    if (index + 1 < windowSize) return { ...EMPTY_WINDOW };

    const window = ranks.slice(index + 1 - windowSize, index + 1);
    if (window.some((rank) => typeof rank !== "number")) {
      return { ...EMPTY_WINDOW };
    }

    const values = window as number[];
    const best = Math.min(...values);
    const worst = Math.max(...values);
    const total = values.reduce((sum, rank) => sum + rank, 0);

    return {
      avg: Math.round((total / values.length) * 10) / 10,
      best,
      worst,
      range: worst - best,
    };
  });
}
```

- [ ] **Step 4: Tests laufen lassen**

Run: `npx vitest run --project unit server/services/serp/__tests__/rank-rolling.test.ts`
Expected: PASS, sieben Fälle.

- [ ] **Step 5: Lint und Commit**

```bash
npm run lint
git add server/services/serp/ranking-shapes.ts server/services/serp/__tests__/rank-rolling.test.ts
git commit -m "feat(serp): add rolling rank window statistics

Pure functions over a rank array, next to aggregateRankHistory. These back the
average, best/worst and range KPI tiles, which are aggregates over the whole
period today and therefore have no daily value to chart.

A window reports null unless it holds seven consecutive ranked days. Averaging
over a partial window yields a figure whose meaning shifts with how many days
it covered, which a chart line cannot convey."
```

---

### Task 5: Tagesserien in `RankHistoryPoint` und `history.ts`

**Files:**

- Modify: `shared/types/serp-rankings.ts:197-203`
- Modify: `server/services/serp/ranking-shapes.ts` (`mergeRankAndClicksByDate` ersetzen)
- Modify: `server/services/serp/history.ts`
- Create: `server/services/serp/__tests__/history-series.test.ts`

**Interfaces:**

- Consumes: `rollingRankWindows`, `ROLLING_RANK_WINDOW_DAYS` aus Task 4; `matchKeywordCompetitors`, `computeSerpMovement` aus `keyword-competitors.ts`; `toItems`, `toFeatures` aus `ranking-shapes.ts`.
- Produces:
  - `RankHistoryPoint` mit acht neuen Feldern (siehe Step 3)
  - `export function buildRankHistoryPoints(input: RankHistoryInput): RankHistoryPoint[]` in `ranking-shapes.ts` — reine Funktion, ersetzt `mergeRankAndClicksByDate`

  Task 6 legt Registry-Einträge an, deren Schlüssel exakt diesen Feldnamen entsprechen.
  Task 8 liest sie in `chartTrend`.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

Create `server/services/serp/__tests__/history-series.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildRankHistoryPoints } from "#server/services/serp/ranking-shapes";

const day = (
  date: string,
  rank: number | null,
  urls: string[],
  features: string[] = [],
) => ({
  date,
  rank,
  items: urls.map((url, index) => ({
    rank: index + 1,
    url,
    domain: new URL(url).hostname,
    title: url,
  })),
  featureCount: features.length,
});

describe("buildRankHistoryPoints", () => {
  it("counts only tracked competitors that stood on the SERP that day", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-03", 4, ["https://a.de/x", "https://b.de/y"]),
        day("2026-08-04", 4, ["https://a.de/x"]),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [
        { domain: "a.de", label: null },
        { domain: "b.de", label: null },
        { domain: "c.de", label: null },
      ],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.competitorsPresent).toBe(2);
    expect(points[1]?.competitorsPresent).toBe(1);
  });

  it("leaves SERP movement null on the first day, with no predecessor to compare against", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-03", 4, ["https://a.de/x"]),
        day("2026-08-04", 4, ["https://b.de/y"]),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.serpMovement).toBeNull();
    // a.de/x left, b.de/y entered
    expect(points[1]?.serpMovement).toBe(2);
  });

  it("spreads a month's search volume across every day of that month", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-07-31", 4, []),
        day("2026-08-01", 4, []),
        day("2026-08-02", 4, []),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map([["2026-08", 30]]),
      windowSize: 7,
    });

    expect(points[0]?.searchVolume).toBeNull();
    expect(points[1]?.searchVolume).toBe(30);
    expect(points[2]?.searchVolume).toBe(30);
  });

  it("keeps GSC clicks null on days GSC reported nothing", () => {
    const points = buildRankHistoryPoints({
      days: [day("2026-08-03", 4, []), day("2026-08-04", 4, [])],
      clicksByDate: new Map([["2026-08-03", 0]]),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    // 0 is a real reported value; absence is not the same thing.
    expect(points[0]?.gscClicks).toBe(0);
    expect(points[1]?.gscClicks).toBeNull();
  });

  it("fills the rolling fields once the window is complete", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-01", 10, []),
        day("2026-08-02", 20, []),
        day("2026-08-03", 30, []),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 3,
    });

    expect(points[0]?.avgRankRolling).toBeNull();
    expect(points[2]).toMatchObject({
      avgRankRolling: 20,
      bestRankRolling: 10,
      worstRankRolling: 30,
      rankRangeRolling: 20,
    });
  });

  it("carries the per-day feature count straight through", () => {
    const points = buildRankHistoryPoints({
      days: [day("2026-08-03", 4, [], ["featured_snippet", "images"])],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.featureCount).toBe(2);
  });
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit server/services/serp/__tests__/history-series.test.ts`
Expected: FAIL mit „No 'buildRankHistoryPoints' export is defined".

- [ ] **Step 3: `RankHistoryPoint` erweitern**

In `shared/types/serp-rankings.ts`, den bestehenden Typ ersetzen:

```ts
export type RankHistoryPoint = {
  date: string;
  /** null on days with no measurement (should not happen once tracking starts). */
  exactRank: number | null;
  /** null on days with no GSC data — never 0, so charts must not interpolate. */
  gscClicks: number | null;
  /** Tracked competitors that stood on this SERP that day. */
  competitorsPresent: number | null;
  /** entered + left versus the previous measured day. Null on the first day
   * of the range, which has no predecessor inside the query. */
  serpMovement: number | null;
  /** SERP features present that day. */
  featureCount: number | null;
  /** Search volume of this day's month, spread across its days. Null for
   * months with no keyword_search_volume entry. */
  searchVolume: number | null;
  /** Trailing 7-day rank statistics. All null until the window is complete. */
  avgRankRolling: number | null;
  bestRankRolling: number | null;
  worstRankRolling: number | null;
  rankRangeRolling: number | null;
};
```

- [ ] **Step 4: `buildRankHistoryPoints` implementieren**

In `server/services/serp/ranking-shapes.ts` `mergeRankAndClicksByDate` (Zeile ~257-267)
**ersetzen** durch:

```ts
export type RankHistoryDay = {
  date: string;
  rank: number | null;
  items: readonly SerpResultItem[];
  featureCount: number;
};

export type RankHistoryInput = {
  days: readonly RankHistoryDay[];
  clicksByDate: ReadonlyMap<string, number>;
  trackedCompetitors: readonly { domain: string; label: string | null }[];
  /** Keyed by `YYYY-MM`. */
  volumeByMonth: ReadonlyMap<string, number>;
  windowSize?: number;
};

/**
 * Turns one measured day per entry into the full chart series.
 *
 * SERP is the backbone: every measured day gets a point. Everything that can
 * only be absent — GSC clicks, a month without volume, the first day's
 * movement, an incomplete rolling window — stays null rather than becoming 0.
 */
export function buildRankHistoryPoints(
  input: RankHistoryInput,
): RankHistoryPoint[] {
  const { days, clicksByDate, trackedCompetitors, volumeByMonth } = input;

  const rolling = rollingRankWindows(
    days.map((day) => day.rank),
    input.windowSize ?? ROLLING_RANK_WINDOW_DAYS,
  );

  return days.map((day, index) => {
    const previous = index > 0 ? days[index - 1] : null;
    const movement = previous
      ? computeSerpMovement(day.items, previous.items)
      : null;

    // ownRank and the average-position map feed only fields this count does
    // not read, so a null rank and an empty map are correct inputs here.
    const competitors = matchKeywordCompetitors(
      trackedCompetitors,
      day.items,
      null,
      new Map(),
    );

    const window = rolling[index] ?? {
      avg: null,
      best: null,
      worst: null,
      range: null,
    };

    return {
      date: day.date,
      exactRank: day.rank,
      gscClicks: clicksByDate.has(day.date)
        ? clicksByDate.get(day.date)!
        : null,
      competitorsPresent: competitors.filter((c) => c.rank !== null).length,
      serpMovement: movement ? movement.entered + movement.left : null,
      featureCount: day.featureCount,
      searchVolume: volumeByMonth.get(day.date.slice(0, 7)) ?? null,
      avgRankRolling: window.avg,
      bestRankRolling: window.best,
      worstRankRolling: window.worst,
      rankRangeRolling: window.range,
    };
  });
}
```

Der Import von `computeSerpMovement` und `matchKeywordCompetitors` kommt oben in die
Import-Liste von `ranking-shapes.ts`:

```ts
import {
  computeSerpMovement,
  matchKeywordCompetitors,
} from "./keyword-competitors";
```

- [ ] **Step 5: Unit-Test grün bekommen**

Run: `npx vitest run --project unit server/services/serp/__tests__/rank-rolling.test.ts server/services/serp/__tests__/history-series.test.ts`
Expected: PASS.

- [ ] **Step 6: `history.ts` auf den neuen Aufbau umstellen**

`server/services/serp/history.ts` — ab Zeile 36 ersetzen:

```ts
const rankingRows = await serpRankingRepo.listBySerpKeywordIdInRange(
  unit.id,
  startDate,
  endDate,
);

const days = rankingRows.map((row) => {
  const items = toItems(row.items);
  return {
    date: row.date,
    rank: ownRankForDomain(items, domain),
    items,
    featureCount: toFeatures(row.features).length,
  };
});

// listByProject, not listCompetitorsWithSummary: the latter runs
// latestSerpItemsByKeyword, a 90-day fan-out over every active keyword's
// items JSON that snapshot.ts already pays once on this same page load.
// Counting which tracked domains appear on a day needs none of its summary
// data.
const trackedCompetitors = await trackedCompetitorRepo.listByProject(projectId);

const volumeRow = await serpKeywordRepo.findVolumeByUnit(
  unit.normalizedKeyword,
  unit.locationCode,
  unit.languageCode,
);
const volumeByMonth = monthlySearchesByMonth(volumeRow?.monthlySearches);
```

Der bestehende GSC-Block (Zeilen 47-77) bleibt unverändert. Der Rückgabewert wird:

```ts
return buildRankHistoryPoints({
  days,
  clicksByDate,
  trackedCompetitors,
  volumeByMonth,
});
```

Imports oben in `history.ts` ergänzen bzw. anpassen:

```ts
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import {
  buildRankHistoryPoints,
  monthlySearchesByMonth,
  toFeatures,
  toItems,
} from "./ranking-shapes";
```

(`mergeRankAndClicksByDate` aus dem Import entfernen — die Funktion existiert nicht mehr.)

- [ ] **Step 7: `monthlySearchesByMonth` ergänzen**

Ans Ende von `server/services/serp/ranking-shapes.ts`:

```ts
/**
 * Indexes DataForSEO's monthly_searches array by `YYYY-MM`.
 *
 * The column lives on keyword_search_volume, keyed by the
 * (normalizedKeyword, locationCode, languageCode) unit — not on the tracked
 * keyword. Rows written before the field existed have it null.
 */
export function monthlySearchesByMonth(value: unknown): Map<string, number> {
  const byMonth = new Map<string, number>();
  if (!Array.isArray(value)) return byMonth;

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { year, month, searchVolume } = entry as Record<string, unknown>;
    if (typeof year !== "number" || typeof month !== "number") continue;
    if (typeof searchVolume !== "number") continue;

    byMonth.set(`${year}-${String(month).padStart(2, "0")}`, searchVolume);
  }

  return byMonth;
}
```

Zugehörigen Test in `server/services/serp/__tests__/history-series.test.ts` ergänzen:

```ts
describe("monthlySearchesByMonth", () => {
  it("indexes DataForSEO monthly entries by YYYY-MM", async () => {
    const { monthlySearchesByMonth } =
      await import("#server/services/serp/ranking-shapes");

    expect(
      monthlySearchesByMonth([
        { year: 2026, month: 8, searchVolume: 30 },
        { year: 2026, month: 12, searchVolume: 90 },
      ]),
    ).toEqual(
      new Map([
        ["2026-08", 30],
        ["2026-12", 90],
      ]),
    );
  });

  it("returns an empty map for rows written before the column existed", async () => {
    const { monthlySearchesByMonth } =
      await import("#server/services/serp/ranking-shapes");

    expect(monthlySearchesByMonth(null).size).toBe(0);
    expect(monthlySearchesByMonth(undefined).size).toBe(0);
  });
});
```

- [ ] **Step 8: Tests und Typecheck**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS ohne neue Fehler.

- [ ] **Step 9: Lint und Commit**

```bash
npm run lint
git add shared/types/serp-rankings.ts server/services/serp/ranking-shapes.ts server/services/serp/history.ts server/services/serp/__tests__/history-series.test.ts
git commit -m "feat(serp): derive the full chart series in rank history

RankHistoryPoint carried date, exactRank and gscClicks, which is why seven of
eight KPI tiles had nothing to chart. It now also carries competitors present,
SERP movement, feature count, search volume and the four rolling rank fields.

Everything but the competitor list and the volume row comes from serp_rankings
rows history.ts already loads. Competitors come from listByProject rather than
listCompetitorsWithSummary, whose 90-day fan-out snapshot.ts already pays on
the same page load."
```

---

### Task 6: Registry-Einträge für die neuen Metriken

**Files:**

- Modify: `shared/utils/project-performance-chart.ts` (`PERFORMANCE_CHART_METRICS`, `PerformanceTrendPoint`, `getPerformanceTrendMetricValue`)
- Modify: `app/utils/__tests__/project-performance-chart.test.ts`

**Interfaces:**

- Consumes: `aggregation`/`inverted`/`domain` aus Tasks 1-2; die Feldnamen aus Task 5.
- Produces: die Metrik-Schlüssel `avgRankRolling`, `bestRankRolling`, `worstRankRolling`, `rankRangeRolling`, `competitorsPresent`, `serpMovement`, `featureCount`, `searchVolume`, `bestWorstBand`. Tasks 7 und 8 benutzen sie.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

Im `describe`-Block „project performance chart bucket aggregation" ergänzen:

```ts
it("registers the SERP keyword detail metrics with their bucket rules", async () => {
  const { getPerformanceMetricDefinition } =
    await import("../project-performance-chart");

  // Flow: what happened that day. Summing a week gives "21 changes this
  // week"; averaging would describe an average day nobody asked about.
  expect(getPerformanceMetricDefinition("serpMovement").aggregation).toBe(
    "sum",
  );
  // Stock: what was true that day. A sum would claim 28 competitors where
  // four stood on seven days.
  expect(getPerformanceMetricDefinition("competitorsPresent").aggregation).toBe(
    "avg",
  );
  // Step: holds its value until the month changes.
  expect(getPerformanceMetricDefinition("searchVolume").aggregation).toBe(
    "last",
  );
  // Already an extremum — inherits its own, not a mean of rolling extremes.
  expect(getPerformanceMetricDefinition("bestRankRolling").aggregation).toBe(
    "min",
  );
  expect(getPerformanceMetricDefinition("worstRankRolling").aggregation).toBe(
    "max",
  );
  expect(getPerformanceMetricDefinition("rankRangeRolling").aggregation).toBe(
    "max",
  );
});

it("shares the rank domain across every rank-like metric so they can be read together", async () => {
  const { getPerformanceMetricDefinition } =
    await import("../project-performance-chart");

  for (const key of [
    "exactRank",
    "avgRankRolling",
    "bestRankRolling",
    "worstRankRolling",
  ] as const) {
    expect(getPerformanceMetricDefinition(key).domain).toEqual({
      min: 1,
      max: 100,
    });
    expect(getPerformanceMetricDefinition(key).inverted).toBe(true);
  }

  // A span, not a position: bigger is worse but it is not a rank.
  const range = getPerformanceMetricDefinition("rankRangeRolling");
  expect(range.domain).toBeUndefined();
  expect(range.inverted).toBeUndefined();
});

it("describes the best/worst band by its two edges rather than a value field", async () => {
  const { getPerformanceMetricDefinition } =
    await import("../project-performance-chart");

  const band = getPerformanceMetricDefinition("bestWorstBand");
  expect(band.chartType).toBe("band");
  expect(band.bandKeys).toEqual(["bestRankRolling", "worstRankRolling"]);
  expect(band).not.toHaveProperty("aggregation");
});

it("reads each new metric off its own field instead of falling back to clicks", async () => {
  const { getPerformanceTrendMetricValue } =
    await import("../project-performance-chart");

  const point = {
    date: "2026-08-03",
    clicks: 99,
    competitorsPresent: 4,
    serpMovement: 3,
    featureCount: 2,
    searchVolume: 30,
    avgRankRolling: 12.5,
  };

  expect(getPerformanceTrendMetricValue(point, "competitorsPresent")).toBe(4);
  expect(getPerformanceTrendMetricValue(point, "serpMovement")).toBe(3);
  expect(getPerformanceTrendMetricValue(point, "featureCount")).toBe(2);
  expect(getPerformanceTrendMetricValue(point, "searchVolume")).toBe(30);
  expect(getPerformanceTrendMetricValue(point, "avgRankRolling")).toBe(12.5);
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts -t "SERP keyword detail metrics"`
Expected: FAIL — `getPerformanceMetricDefinition("serpMovement")` liefert `undefined`.

- [ ] **Step 3: Registry-Typ auf eine diskriminierte Union bringen**

In `shared/utils/project-performance-chart.ts`, vor `PERFORMANCE_CHART_METRICS`:

```ts
/**
 * A band has no field of its own on PerformanceTrendPoint — it names two
 * metrics that supply its edges, and each of those brings its own bucket
 * rule. Discriminating on chartType is what keeps both mistakes unwritable:
 * a value metric without an aggregation rule, and a band without edges.
 */
export type PerformanceChartMetricDefinition =
  | {
      key: string;
      label: string;
      chartLabel: string;
      color: string;
      chartType: "line" | "bar";
      aggregation: PerformanceMetricAggregation;
      inverted?: boolean;
      domain?: { min: number; max: number };
    }
  | {
      key: string;
      label: string;
      chartLabel: string;
      color: string;
      chartType: "band";
      bandKeys: readonly [string, string];
      inverted?: boolean;
      domain?: { min: number; max: number };
    };
```

Und die Array-Deklaration absichern:

```ts
export const PERFORMANCE_CHART_METRICS = [
  // ... alle Einträge
] as const satisfies readonly PerformanceChartMetricDefinition[];
```

- [ ] **Step 4: Die neun neuen Einträge anfügen**

Ans Ende von `PERFORMANCE_CHART_METRICS`, nach `exactRank`:

```ts
  {
    key: "avgRankRolling",
    label: "Ø Rang (7 Tage)",
    chartLabel: "Ø Rang",
    color: "#26a69a",
    chartType: "line",
    aggregation: "avg",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "bestRankRolling",
    label: "Bester Rang (7 Tage)",
    chartLabel: "Bester Rang",
    color: "#9ccc65",
    chartType: "line",
    aggregation: "min",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "worstRankRolling",
    label: "Schlechtester Rang (7 Tage)",
    chartLabel: "Schlechtester Rang",
    color: "#ef5350",
    chartType: "line",
    aggregation: "max",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "rankRangeRolling",
    label: "Spannweite (7 Tage)",
    chartLabel: "Spannweite",
    color: "#ab47bc",
    chartType: "line",
    aggregation: "max",
  },
  {
    key: "competitorsPresent",
    label: "Competitors auf SERP",
    chartLabel: "Competitors",
    color: "#f4511e",
    chartType: "line",
    aggregation: "avg",
  },
  {
    key: "serpMovement",
    label: "SERP-Bewegung",
    chartLabel: "Bewegung",
    color: "#ffa726",
    chartType: "bar",
    aggregation: "sum",
  },
  {
    key: "featureCount",
    label: "SERP-Features",
    chartLabel: "Features",
    color: "#29b6f6",
    chartType: "line",
    aggregation: "avg",
  },
  {
    key: "searchVolume",
    label: "Suchvolumen",
    chartLabel: "Suchvolumen",
    color: "#7e57c2",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "bestWorstBand",
    label: "Beste / Schlechteste",
    chartLabel: "Beste / Schlechteste",
    color: "#78909c",
    chartType: "band",
    bandKeys: ["bestRankRolling", "worstRankRolling"],
    inverted: true,
    domain: { min: 1, max: 100 },
  },
```

`serpMovement` ist als `bar` gerendert, nicht als Linie: Es ist eine Flussgröße wie
`newKeywords`/`newPages`, und eine Linie durch Tageszählungen suggeriert einen stetigen Verlauf,
den es nicht gibt.

- [ ] **Step 5: `PerformanceTrendPoint` um die acht Wertefelder erweitern**

```ts
  exactRank?: number;
  avgRankRolling?: number;
  bestRankRolling?: number;
  worstRankRolling?: number;
  rankRangeRolling?: number;
  competitorsPresent?: number;
  serpMovement?: number;
  featureCount?: number;
  searchVolume?: number;
```

`bestWorstBand` bekommt **kein** Feld — das Band liest die beiden Kanten.

- [ ] **Step 6: `getPerformanceTrendMetricValue` erweitern**

Vor der abschließenden `return finiteOrNull(point.clicks);`-Zeile einfügen:

```ts
if (metric === "avgRankRolling") return finiteOrNull(point.avgRankRolling);
if (metric === "bestRankRolling") return finiteOrNull(point.bestRankRolling);
if (metric === "worstRankRolling") return finiteOrNull(point.worstRankRolling);
if (metric === "rankRangeRolling") return finiteOrNull(point.rankRangeRolling);
if (metric === "competitorsPresent")
  return finiteOrNull(point.competitorsPresent);
if (metric === "serpMovement") return finiteOrNull(point.serpMovement);
if (metric === "featureCount") return finiteOrNull(point.featureCount);
if (metric === "searchVolume") return finiteOrNull(point.searchVolume);
if (metric === "bestWorstBand") return null;
```

- [ ] **Step 7: Den Re-Export-Shim nachziehen**

In `app/utils/project-performance-chart.ts` die neuen Typ-Exporte ergänzen:

```ts
  type PerformanceChartMetricDefinition,
  type PerformanceMetricAggregation,
```

- [ ] **Step 8: Tests und Typecheck**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS. Der Typecheck prüft hier vor allem, dass jeder Nicht-Band-Eintrag ein
`aggregation` trägt.

- [ ] **Step 9: Lint und Commit**

```bash
npm run lint
git add shared/utils/project-performance-chart.ts app/utils/project-performance-chart.ts app/utils/__tests__/project-performance-chart.test.ts
git commit -m "feat(chart): register the SERP keyword detail metrics

Nine entries: four rolling rank series, competitors present, SERP movement,
feature count, search volume, and the best/worst band.

The registry type becomes a union discriminated on chartType, so a value
metric cannot be declared without a bucket rule and a band cannot be declared
without its two edges. Every rank-like metric shares the fixed 1-100 domain,
which is what lets the band and the rank line be read against each other."
```

---

### Task 7: Band-Rendering

**Files:**

- Modify: `app/components/app/PrototypeTrendChart.vue` (`series`-computed, neues `bands`-computed, Template)
- Modify: `app/utils/__tests__/project-performance-chart.test.ts`

**Interfaces:**

- Consumes: `bestWorstBand` aus Task 6, `buildPerformanceChartPointCoordinates`.
- Produces: `export function buildPerformanceChartBandSegments(...)` in `shared/utils/project-performance-chart.ts` — Task 8 benutzt sie nicht direkt, sie ist nur für den Chart und dessen Tests.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

Im `describe`-Block „project performance chart bucket aggregation" ergänzen:

```ts
it("builds a band polygon from the upper edge forward and the lower edge back", async () => {
  const { buildPerformanceChartBandSegments } =
    await import("../project-performance-chart");

  const segments = buildPerformanceChartBandSegments([5, 5, 5], [9, 9, 9], {
    width: 100,
    padding: 10,
    top: 0,
    bottom: 100,
    inverted: true,
    minValue: 1,
    maxValue: 100,
  });

  expect(segments).toHaveLength(1);
  const coordinates = segments[0]!.split(" ");
  expect(coordinates).toHaveLength(6);
  // Forward along the top edge, then back along the bottom edge.
  expect(coordinates[0]!.split(",")[0]).toBe("10.0");
  expect(coordinates[2]!.split(",")[0]).toBe("90.0");
  expect(coordinates[3]!.split(",")[0]).toBe("90.0");
  expect(coordinates[5]!.split(",")[0]).toBe("10.0");
});

it("breaks the band at gaps rather than spanning a period it never measured", async () => {
  const { buildPerformanceChartBandSegments } =
    await import("../project-performance-chart");

  const segments = buildPerformanceChartBandSegments(
    [5, 5, null, 5, 5],
    [9, 9, null, 9, 9],
    {
      width: 100,
      padding: 10,
      top: 0,
      bottom: 100,
      inverted: true,
      minValue: 1,
      maxValue: 100,
    },
  );

  expect(segments).toHaveLength(2);
});

it("skips a single-day run, which has no area to fill", async () => {
  const { buildPerformanceChartBandSegments } =
    await import("../project-performance-chart");

  expect(
    buildPerformanceChartBandSegments([5, null, 5], [9, null, 9], {
      width: 100,
      padding: 10,
      top: 0,
      bottom: 100,
      inverted: true,
      minValue: 1,
      maxValue: 100,
    }),
  ).toEqual([]);
});

it("puts a band edge and the rank line at the same height for the same rank", async () => {
  const { buildPerformanceChartBandSegments, buildPerformanceChartPoints } =
    await import("../project-performance-chart");

  const options = {
    width: 100,
    padding: 10,
    top: 0,
    bottom: 100,
    inverted: true,
    minValue: 1,
    maxValue: 100,
  };

  const line = buildPerformanceChartPoints([5, 5], options).split(" ");
  const band = buildPerformanceChartBandSegments(
    [5, 5],
    [9, 9],
    options,
  )[0]!.split(" ");

  expect(band[0]).toBe(line[0]);
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts -t "band"`
Expected: FAIL mit „buildPerformanceChartBandSegments is not a function".

- [ ] **Step 3: Segment-Builder implementieren**

In `shared/utils/project-performance-chart.ts`, neben `buildPerformanceChartPoints`:

```ts
/**
 * Polygon point-strings for a band between two edge series, one per
 * uninterrupted run.
 *
 * A single polygon across the whole range would claim a span on days that
 * were never measured. Both edges are laid out with the same options as the
 * line they wrap, so a shared fixed domain puts equal values at equal
 * heights.
 */
export function buildPerformanceChartBandSegments(
  upperValues: readonly (number | null)[],
  lowerValues: readonly (number | null)[],
  options: PerformanceChartPointOptions,
): string[] {
  const upper = buildPerformanceChartPointCoordinates(upperValues, options);
  const lower = buildPerformanceChartPointCoordinates(lowerValues, options);

  const segments: string[] = [];
  let run: {
    upper: PerformanceChartPointCoordinate;
    lower: PerformanceChartPointCoordinate;
  }[] = [];

  const flush = () => {
    // One x-position is a line, not an area.
    if (run.length > 1) {
      const forward = run.map(
        (p) => `${p.upper.x.toFixed(1)},${p.upper.y.toFixed(1)}`,
      );
      const backward = [...run]
        .reverse()
        .map((p) => `${p.lower.x.toFixed(1)},${p.lower.y.toFixed(1)}`);
      segments.push([...forward, ...backward].join(" "));
    }
    run = [];
  };

  for (let index = 0; index < upper.length; index += 1) {
    const upperPoint = upper[index];
    const lowerPoint = lower[index];

    if (!upperPoint || !lowerPoint) {
      flush();
      continue;
    }

    run.push({ upper: upperPoint, lower: lowerPoint });
  }

  flush();

  return segments;
}
```

- [ ] **Step 4: Test grün bekommen**

Run: `npx vitest run --project unit app/utils/__tests__/project-performance-chart.test.ts -t "band"`
Expected: PASS, vier Fälle.

- [ ] **Step 5: Band im Chart berechnen**

In `app/components/app/PrototypeTrendChart.vue`. Das bestehende `series`-computed muss
Band-Einträge überspringen — direkt nach `activeMetricDefinitions.value` filtern:

```ts
const series = computed(() =>
  activeMetricDefinitions.value
    .filter((metric) => metric.chartType !== "band")
    .map((metric) => {
      // ... unverändert
```

Danach ein eigenes computed für die Bänder:

```ts
const bands = computed(() =>
  activeMetricDefinitions.value
    .filter((metric) => metric.chartType === "band")
    .flatMap((metric) => {
      const [upperKey, lowerKey] = metric.bandKeys;
      const options = {
        width: chartWidth.value,
        padding,
        top: chartTop,
        bottom: chartBottom,
        inverted: metric.inverted === true,
        ...(metric.domain
          ? { minValue: metric.domain.min, maxValue: metric.domain.max }
          : {}),
      };

      // Upper edge of the drawn area is the BEST rank: the axis is inverted,
      // so the smaller number sits higher on screen.
      return buildPerformanceChartBandSegments(
        chartTrend.value.map((point) =>
          getPerformanceTrendMetricValue(point, upperKey),
        ),
        chartTrend.value.map((point) =>
          getPerformanceTrendMetricValue(point, lowerKey),
        ),
        options,
      ).map((points, index) => ({
        key: `${metric.key}-${index}`,
        color: metric.color,
        points,
      }));
    }),
);
```

`buildPerformanceChartBandSegments` in die Import-Liste oben aufnehmen.

- [ ] **Step 6: Band ins Template**

In `app/components/app/PrototypeTrendChart.vue` **unmittelbar vor** dem `<template v-for="metricSeries in series" :key="bars-...">`-Block (Zeile ~1086) einfügen, damit das Band hinter Balken und Linien liegt:

```html
<polygon
  v-for="band in bands"
  :key="band.key"
  :points="band.points"
  :fill="band.color"
  fill-opacity="0.12"
  stroke="none"
/>
```

- [ ] **Step 7: Prüfen, dass ein reines Band das Chart nicht für leer hält**

`hasVisibleSeries` steuert die „Keine Verlaufsdaten"-Meldung. Es muss Bänder mitzählen, sonst
zeigt ein allein ausgewähltes Band Fläche **und** Leermeldung. Die Definition finden und um
`|| bands.value.length > 0` erweitern:

Run: `grep -n "hasVisibleSeries" app/components/app/PrototypeTrendChart.vue`

```ts
const hasVisibleSeries = computed(
  () => series.value.length > 0 || bands.value.length > 0,
);
```

- [ ] **Step 8: Tests und Typecheck**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS ohne neue Fehler.

- [ ] **Step 9: Lint und Commit**

```bash
npm run lint
git add shared/utils/project-performance-chart.ts app/components/app/PrototypeTrendChart.vue app/utils/__tests__/project-performance-chart.test.ts
git commit -m "feat(chart): render the best/worst rank band

The band is drawn as one polygon per uninterrupted run, behind the lines. A
single polygon across the range would assert a span on days that were never
measured, which is the same reason gscClicks stays null instead of zero.

Both edges use the rank domain, so band and rank line put equal ranks at equal
heights. A run of one day produces no polygon — an area needs two x positions."
```

---

### Task 8: Neun Tiles, Raster, Akzentfarben, Chart-Daten

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue` (`kpiCards`, `chartTrend`, Template)
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts` (`serp.detail.kpi.*`)
- Modify: `app/pages/project-serp-keyword-detail.test.ts`

**Interfaces:**

- Consumes: `RankHistoryPoint`-Felder aus Task 5, Metrik-Schlüssel aus Task 6, Band aus Task 7.
- Produces: `kpiCards[].metric: PerformanceChartMetric` (nicht mehr nullable). Task 9 verdrahtet die Persistenz an dieselben Karten.

Drei bestehende Tests halten den heutigen Zustand fest und werden hier bewusst umgekehrt.
Sie sind Entscheidungsprotokolle, keine zufälligen Assertions.

- [ ] **Step 1: Bestehende Tests auf den Zielzustand umschreiben**

In `app/pages/project-serp-keyword-detail.test.ts`:

Den Fall „does not map the GSC clicks field into chart data it cannot render correctly" samt
seinem Kommentarblock ersetzen durch:

```ts
// Decision record, superseding the one from the previous redesign:
// PerformanceTrendPoint.clicks is optional now, so a day without GSC data
// can leave the field out instead of being forced to claim zero clicks.
// That removes the reason the mapping was deleted rather than wired up.
it("charts the GSC clicks it loads instead of throwing them away", () => {
  expect(source).toContain("clicks: point.gscClicks ?? undefined");
  expect(source).not.toMatch(/clicks:\s*0/);
});
```

Den Fall „renders eight KPI cards" auf neun erweitern:

```ts
it("renders nine KPI cards, each answering a different question", () => {
  const cardKeys = [...source.matchAll(/key: "(\w+)"/g)].map((m) => m[1]);
  expect(cardKeys).toEqual([
    "current",
    "avg",
    "bestWorst",
    "range",
    "competitors",
    "movement",
    "volume",
    "features",
    "gscClicks",
  ]);
  expect(source).toContain("kpi.current");
  expect(source).toContain("kpi.avg");
});
```

Im Fall „refuses to deselect the last chart metric" den Kommentar ersetzen (die Assertions
bleiben unverändert gültig):

```ts
// Every KPI card is selectable now, so the empty selection is reached by
// deselecting all nine rather than by a single click — but the guard is
// the same. normalizePerformanceMetrics falls back to
// ["clicks", "impressions"] for an empty selection, and impressions has
// no series on this page, so an emptied selection would draw nothing.
```

- [ ] **Step 2: Neue Assertions für Raster und Akzentfarbe ergänzen**

```ts
it("gives every card the colour of the series it toggles", () => {
  expect(source).toContain(':accent-color="metricColor(card.metric)"');
  expect(source).toContain("getPerformanceMetricDefinition");
});

it("closes the grid at three columns so nine cards leave no ragged row", () => {
  expect(source).toContain("md:grid-cols-3");
  expect(source).not.toContain("md:grid-cols-4");
});

it("selects every card, with no card left without a metric", () => {
  expect(source).not.toContain("metric: null");
  expect(source).not.toContain(':selectable="card.metric !== null"');
});

it("sums GSC clicks over the selected range rather than reusing the 28-day overlay", () => {
  // detail.gscClicks is a deliberately fixed rolling 28-day window
  // (server/services/serp/detail.ts). A card whose click matches a series
  // over the selected range must report that same range.
  const cardIndex = source.indexOf('key: "gscClicks"');
  expect(cardIndex).toBeGreaterThan(-1);
  expect(source).toContain("rangeGscClicks");
});
```

- [ ] **Step 3: Tests laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/pages/project-serp-keyword-detail.test.ts`
Expected: FAIL in den umgeschriebenen und neuen Fällen.

- [ ] **Step 4: i18n-Schlüssel ergänzen**

In `i18n/locales/de.ts`, im Block `serp.detail.kpi` (ab Zeile ~600):

```ts
        gscClicksLabel: "GSC Klicks",
        gscClicksRangeUnit: "im Zeitraum",
```

In `i18n/locales/en.ts` an gleicher Stelle:

```ts
        gscClicksLabel: "GSC clicks",
        gscClicksRangeUnit: "in range",
```

Der bestehende Schlüssel `gscClicks` („GSC {clicks} Klicks · 28 Tage") bleibt unverändert und
wird zur Caption des neuen Tiles.

- [ ] **Step 5: `chartTrend` auf die neuen Felder umstellen**

In `[keyword].vue` den Kommentarblock Zeile 293-306 und das `chartTrend`-computed ersetzen:

```ts
// Every field the history endpoint derives is charted. `?? undefined`
// rather than `?? 0` throughout: PerformanceTrendPoint's fields are
// optional, and a missing day must leave a gap instead of drawing a zero.
const chartTrend = computed<PerformanceTrendPoint[]>(() =>
  (history.value?.history ?? []).map((point) => ({
    date: point.date,
    clicks: point.gscClicks ?? undefined,
    exactRank: point.exactRank ?? undefined,
    avgRankRolling: point.avgRankRolling ?? undefined,
    bestRankRolling: point.bestRankRolling ?? undefined,
    worstRankRolling: point.worstRankRolling ?? undefined,
    rankRangeRolling: point.rankRangeRolling ?? undefined,
    competitorsPresent: point.competitorsPresent ?? undefined,
    serpMovement: point.serpMovement ?? undefined,
    featureCount: point.featureCount ?? undefined,
    searchVolume: point.searchVolume ?? undefined,
  })),
);

const rangeGscClicks = computed(() => {
  const points = history.value?.history ?? [];
  const measured = points.filter(
    (point): point is typeof point & { gscClicks: number } =>
      point.gscClicks !== null,
  );
  if (measured.length === 0) return null;
  return measured.reduce((sum, point) => sum + point.gscClicks, 0);
});
```

- [ ] **Step 6: `kpiCards` verdrahten**

In `[keyword].vue` jedes `metric: null` durch den passenden Schlüssel ersetzen:

| Karte         | neu                                                      |
| ------------- | -------------------------------------------------------- |
| `avg`         | `metric: "avgRankRolling" as PerformanceChartMetric`     |
| `bestWorst`   | `metric: "bestWorstBand" as PerformanceChartMetric`      |
| `range`       | `metric: "rankRangeRolling" as PerformanceChartMetric`   |
| `competitors` | `metric: "competitorsPresent" as PerformanceChartMetric` |
| `movement`    | `metric: "serpMovement" as PerformanceChartMetric`       |
| `volume`      | `metric: "searchVolume" as PerformanceChartMetric`       |
| `features`    | `metric: "featureCount" as PerformanceChartMetric`       |

Die Karte `current` behält `metric: "exactRank"`, verliert aber das `| null` im Typ-Cast.

Die Caption der Karte `volume` (heute `serp.detail.kpi.gscClicks`) entfällt dort und wird zur
Caption der neuen Karte. Nach `features` als neunten Eintrag anfügen:

```ts
      {
        key: "gscClicks",
        label: t("serp.detail.kpi.gscClicksLabel"),
        value: rangeGscClicks.value ?? "—",
        unit:
          rangeGscClicks.value !== null
            ? t("serp.detail.kpi.gscClicksRangeUnit")
            : undefined,
        change: undefined,
        tone: undefined,
        // The 28-day figure is a different window than this card's value, so
        // it is labelled as such rather than shown as a bare second number.
        caption:
          d.gscClicks !== null
            ? t("serp.detail.kpi.gscClicks", { clicks: d.gscClicks })
            : undefined,
        metric: "clicks" as PerformanceChartMetric,
      },
```

- [ ] **Step 7: `metricColor` ergänzen und Template anpassen**

Im `<script setup>`-Block, neben `toggleChartMetric`:

```ts
const metricColor = (metric: PerformanceChartMetric) =>
  getPerformanceMetricDefinition(metric).color;
```

`getPerformanceMetricDefinition` in die Import-Liste aufnehmen.

`toggleChartMetric` verliert den `null`-Guard:

```ts
function toggleChartMetric(metric: PerformanceChartMetric) {
  // Every card is selectable, so the selection empties only by deselecting
  // all nine — but togglePerformanceMetric is still the guard against it,
  // because normalizePerformanceMetrics falls back to
  // ["clicks", "impressions"] and impressions has no series here.
  selectedChartMetrics.value = togglePerformanceMetric(
    selectedChartMetrics.value,
    metric,
  );
}
```

Im Template (Zeile ~435-449):

```html
<div
  class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3"
>
  <AppMetricCard
    v-for="card in kpiCards"
    :key="card.key"
    :label="card.label"
    :value="String(card.value)"
    :unit="card.unit"
    :change="card.change"
    :tone="card.tone"
    :caption="card.caption"
    selectable
    :selected="selectedChartMetrics.includes(card.metric)"
    :accent-color="metricColor(card.metric)"
    @toggle="toggleChartMetric(card.metric)"
  />
</div>
```

- [ ] **Step 8: Tests und Typecheck**

Run: `npx vitest run --project unit app/pages/project-serp-keyword-detail.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 9: Volle Suite**

Run: `npm run test:unit`
Expected: PASS ohne neue Fehler.

- [ ] **Step 10: Lint und Commit**

```bash
npm run lint
git add "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/pages/project-serp-keyword-detail.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): make every KPI tile on keyword detail drive the chart

One of eight tiles was selectable, against every sibling page. All nine are
now, each with exactly one metric and the accent colour of the series it
toggles — with nine simultaneously selectable metrics, colour is the only
thing tying a tile to its line.

The new GSC clicks tile sums the selected range rather than reusing
detail.gscClicks, which is a deliberately fixed rolling 28-day window; that
figure stays as the tile's caption, labelled with its window.

The grid moves to three columns so nine tiles close without a ragged row."
```

---

### Task 9: Persistenz von Metrik-Auswahl und Skala

**Files:**

- Modify: `shared/utils/project-performance-chart.ts` (zwei neue Property-Keys)
- Modify: `app/utils/project-performance-chart.ts` (Re-Export)
- Modify: `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`
- Modify: `app/pages/project-serp-keyword-detail.test.ts`

**Interfaces:**

- Consumes: `kpiCards[].metric` und `toggleChartMetric` aus Task 8.
- Produces: nichts für Folge-Tasks — letzter Schritt.

- [ ] **Step 1: Den fehlschlagenden Test schreiben**

In `app/pages/project-serp-keyword-detail.test.ts` ergänzen:

```ts
it("remembers the metric selection and the chart scale across visits", () => {
  expect(source).toContain(
    "PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY",
  );
  expect(source).toContain(
    "PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY",
  );
  expect(source).toContain("/api/user/properties/");
  expect(source).toContain(':aria-busy="selectedChartMetricsPending"');
});

it("starts on the exact rank rather than the shared clicks-and-impressions default", () => {
  // normalizePerformanceMetrics falls back to ["clicks", "impressions"] for
  // an empty stored value. impressions has no series on this page, so the
  // fallback has to be overridden with this page's own default.
  expect(source).toContain("DEFAULT_SERP_KEYWORD_DETAIL_METRICS");
  expect(source).toMatch(
    /DEFAULT_SERP_KEYWORD_DETAIL_METRICS\s*=\s*\[\s*"exactRank"/,
  );
});
```

- [ ] **Step 2: Test laufen lassen und Fehlschlag bestätigen**

Run: `npx vitest run --project unit app/pages/project-serp-keyword-detail.test.ts -t "remembers the metric selection"`
Expected: FAIL.

- [ ] **Step 3: Property-Keys ergänzen**

In `shared/utils/project-performance-chart.ts`, bei den bestehenden Keys (Zeile 1-10):

```ts
export const PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY =
  "project.serpKeywordDetail.selectedMetrics";
export const PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY =
  "project.serpKeywordDetail.chartScale";
```

Beide in `app/utils/project-performance-chart.ts` re-exportieren.

- [ ] **Step 4: Persistenz in der Seite verdrahten**

In `[keyword].vue`, im `<script setup>`. Zuerst den Seiten-Default und das Property-Laden:

```ts
type UserPropertyResponse = { key: string; value: unknown };
type UserPropertyFetchOptions = { headers?: HeadersInit; method?: string };

const userPropertyFetch = $fetch as <T>(
  url: string,
  options?: UserPropertyFetchOptions,
) => Promise<T>;

// normalizePerformanceMetrics falls back to ["clicks", "impressions"] for an
// empty stored value. impressions has no series here, so this page supplies
// its own default instead of inheriting one that would draw nothing.
const DEFAULT_SERP_KEYWORD_DETAIL_METRICS: PerformanceChartMetric[] = [
  "exactRank",
];

const selectedMetricsPropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
)}`;

const { data: selectedMetricsProperty } =
  await useAsyncData<UserPropertyResponse>(
    `user-property:${PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY}`,
    () => userPropertyFetch<UserPropertyResponse>(selectedMetricsPropertyPath),
    {
      default: () => ({
        key: PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
        value: null,
      }),
    },
  );

const readStoredMetrics = (value: unknown) =>
  Array.isArray(value) && value.length > 0
    ? normalizePerformanceMetrics(value)
    : [...DEFAULT_SERP_KEYWORD_DETAIL_METRICS];

const selectedChartMetrics = ref<PerformanceChartMetric[]>(
  readStoredMetrics(selectedMetricsProperty.value?.value),
);
const selectedChartMetricsPending = ref(false);
const lastSavedChartMetrics = ref<PerformanceChartMetric[]>([
  ...selectedChartMetrics.value,
]);
let queuedChartMetrics: PerformanceChartMetric[] | null = null;
let persistChartMetricsPromise: Promise<void> | null = null;
```

Das bestehende `const selectedChartMetrics = ref<PerformanceChartMetric[]>(["exactRank"]);`
(Zeile 279) entfällt.

Dann der Speicher-Pfad, wortgleich zum Muster in
`search-console/keywords/[query].vue:493-538`:

```ts
watch(selectedMetricsProperty, (property) => {
  const metrics = readStoredMetrics(property?.value);
  selectedChartMetrics.value = metrics;
  lastSavedChartMetrics.value = [...metrics];
});

const persistChartMetrics = async (
  metrics: readonly PerformanceChartMetric[],
) => {
  queuedChartMetrics = [...metrics];

  if (persistChartMetricsPromise) return persistChartMetricsPromise;

  persistChartMetricsPromise = (async () => {
    selectedChartMetricsPending.value = true;
    try {
      while (queuedChartMetrics) {
        const nextMetrics = queuedChartMetrics;
        queuedChartMetrics = null;

        try {
          const response = await userPropertyFetch<UserPropertyResponse>(
            selectedMetricsPropertyPath,
            { method: "PUT", body: { value: nextMetrics } },
          );

          const metrics = readStoredMetrics(response.value);
          selectedChartMetrics.value = metrics;
          lastSavedChartMetrics.value = [...metrics];
        } catch (error) {
          console.error("Failed to save SERP keyword metric selection", error);

          if (!queuedChartMetrics) {
            selectedChartMetrics.value = [...lastSavedChartMetrics.value];
          }
        }
      }
    } finally {
      selectedChartMetricsPending.value = false;
      persistChartMetricsPromise = null;
    }
  })();

  return persistChartMetricsPromise;
};
```

`UserPropertyFetchOptions` braucht ein `body`-Feld — die Query-Detail-Seite deklariert es
ebenfalls; deren Typ (Zeile ~157-162) als Vorlage übernehmen.

`toggleChartMetric` speichert nun mit:

```ts
function toggleChartMetric(metric: PerformanceChartMetric) {
  const nextMetrics = togglePerformanceMetric(
    selectedChartMetrics.value,
    metric,
  );

  if (nextMetrics.join("|") === selectedChartMetrics.value.join("|")) return;

  selectedChartMetrics.value = nextMetrics;
  void persistChartMetrics(nextMetrics);
}
```

- [ ] **Step 5: Skala persistieren**

`PrototypeTrendChart` gibt die Skala als `v-model` heraus: Prop `modelValue?: PerformanceChartScale | null`
(Zeile 76), Emit `"update:modelValue": [value: PerformanceChartScale]` (Zeile 96). Ein `null`
bedeutet „noch nichts gespeichert" und lässt das Chart die Skala aus dem Datumsbereich ableiten
(`resolveSelectedChartScale`, Zeile 158-164) — deshalb wird ein fehlender Property-Wert als
`null` durchgereicht und **nicht** auf einen Default gezwungen.

Im `<script setup>` von `[keyword].vue`:

```ts
const chartScalePropertyPath = `/api/user/properties/${encodeURIComponent(
  PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
)}`;

const { data: chartScaleProperty } = await useAsyncData<UserPropertyResponse>(
  `user-property:${PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY}`,
  () => userPropertyFetch<UserPropertyResponse>(chartScalePropertyPath),
  {
    default: () => ({
      key: PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
      value: null,
    }),
  },
);

// null, not a default: the chart reads that as "derive it from the date
// range", which is the right first impression for a keyword nobody has set
// a scale for yet.
const selectedChartScale = computed<PerformanceChartScale | null>(() =>
  chartScaleProperty.value?.value
    ? normalizePerformanceChartScale(chartScaleProperty.value.value)
    : null,
);

async function persistChartScale(scale: PerformanceChartScale) {
  try {
    chartScaleProperty.value = await userPropertyFetch<UserPropertyResponse>(
      chartScalePropertyPath,
      { method: "PUT", body: { value: scale } },
    );
  } catch (error) {
    console.error("Failed to save SERP keyword chart scale", error);
  }
}
```

`normalizePerformanceChartScale`, `PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY` und
`type PerformanceChartScale` in die Import-Liste aufnehmen.

Im Template am `AppPrototypeTrendChart` ergänzen — dieselben zwei Attribute wie auf der
Projektübersicht (`index.vue:824` und `:833`):

```html
:model-value="selectedChartScale" @update:model-value="persistChartScale"
```

- [ ] **Step 6: `aria-busy` ans Tile**

```html
:aria-busy="selectedChartMetricsPending"
```

an `AppMetricCard` im Template ergänzen.

- [ ] **Step 7: Tests und Typecheck**

Run: `npx vitest run --project unit app/pages/project-serp-keyword-detail.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 8: Volle Suite**

Run: `npm run test:unit`
Expected: PASS ohne neue Fehler.

- [ ] **Step 9: Lint und Commit**

```bash
npm run lint
git add shared/utils/project-performance-chart.ts app/utils/project-performance-chart.ts "app/pages/project/[project]/serp-tracking/rankings/[keyword].vue" app/pages/project-serp-keyword-detail.test.ts
git commit -m "feat(serp): remember chart metric selection and scale on keyword detail

The selection was a bare ref, so it reset on every visit while the query- and
page-detail pages have persisted theirs for a while. Same optimistic pattern:
local state first, save in the background, aria-busy while it is in flight,
revert to the last saved value on failure.

The page supplies its own default of ['exactRank'] rather than inheriting
normalizePerformanceMetrics' ['clicks', 'impressions'] fallback, which would
select impressions — a metric with no series here."
```

---

## Manuelle Abnahme

Nach Task 9, im laufenden Dev-Server (`npm run dev`), auf einer Keyword-Detailseite:

- [ ] Alle neun Tiles reagieren auf Klick und färben sich in ihrer Serienfarbe.
- [ ] Die Skala „Wöchentlich" zeigt eine Rangkurve statt „Keine Verlaufsdaten für diese Metrik" — der Defekt aus Task 1, im echten Browser.
- [ ] „Beste / Schlechteste" zeichnet eine Fläche um die Rangkurve, nicht eine zweite Linie.
- [ ] Bei einem Keyword mit Messlücken bricht die Fläche an den Lücken ab.
- [ ] Ein Reload behält Metrik-Auswahl und Skala.
- [ ] Das Abwählen der letzten verbliebenen Metrik ändert nichts.

---

## Selbstprüfung des Plans

**Spec-Abdeckung.** Jeder Abschnitt der Spec hat eine Task: Datenvertrag → 3, 5, 6;
serverseitige Ableitung → 4, 5; Null-Regeln → 4, 5; Registry → 1, 2, 6; Aggregationstabelle → 1, 6;
Band-Rendering → 7; Tile-Verdrahtung → 8; Wert des GSC-Klick-Tiles → 8; Persistenz → 9;
i18n → 8; bestehende umzukehrende Tests → 8; Reihenfolge → Task-Nummerierung.

**Platzhalter.** Keine. Der einzige Schritt, der zunächst auf ein nachzuschlagendes Muster
verwies (Task 9, Step 5, Skalen-Persistenz), ist ausgeschrieben: `PrototypeTrendChart` gibt die
Skala als `v-model` heraus (`modelValue`-Prop Zeile 76, `update:modelValue`-Emit Zeile 96), und
`null` bedeutet dort „aus dem Datumsbereich ableiten".

**Typkonsistenz.** `rollingRankWindows` (Task 4) → `buildRankHistoryPoints` (Task 5) →
`RankHistoryPoint`-Felder (Task 5) → Registry-Schlüssel (Task 6) → `chartTrend`-Felder (Task 8):
durchgehend dieselben neun Namen. `PerformanceMetricAggregation` (Task 1) wird in Task 6 vom
Union-Typ verlangt. `buildPerformanceChartBandSegments` (Task 7) nimmt
`PerformanceChartPointOptions`, denselben Typ wie `buildPerformanceChartPoints`.
