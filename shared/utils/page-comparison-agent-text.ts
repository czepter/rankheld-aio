/* The whole analysis of the page comparison as Markdown, for pasting into an AI
   tool. It reuses the row builders the sections are drawn from, so a number in
   the text is the number on the page. Pure: no fetching, no DOM. */
import {
  SCORE_AREA_KEYS,
  type ComparisonPositionHistoryDto,
  type PageComparisonDto,
  type PageComparisonPageDto,
} from "~~/shared/types/page-comparison";
import type { GapMeasure } from "~~/shared/types/measures";

import type { Translate } from "./messages";
import { formatCount, formatDateTime, formatIsoDay } from "./detail-format";
import { formatUsd } from "./money";
import { pageProblem } from "./page-comparison-page-state";
import type { Cell, CompareRow } from "./page-comparison-rows";
import {
  buildContentRows,
  buildGapRows,
  buildHeadingRows,
  buildScoreRows,
  buildSearchRows,
} from "./page-comparison-rows-overview";
import {
  buildLighthouseRows,
  buildLinksRows,
  buildTrustRows,
  lighthouseHint,
} from "./page-comparison-rows-details";
import { gapAreaTitleKey } from "./page-comparison-gaps";

const NS = "pageComparison.";
const A = `${NS}agent.`;
const DASH = "–";

export type AgentTextInput = {
  /** With every term row: `derived.terms` is read in full. */
  cmp: PageComparisonDto;
  positions: ComparisonPositionHistoryDto | null;
  /** The measures made from the gaps, by gap key. */
  measures?: Record<string, GapMeasure>;
  /** "Desktop · Deutschland"; the keyword's market as the header shows it. */
  market?: string;
  /** The address of the page in the app. */
  appUrl?: string;
  locale?: string;
};

/* ---- Markdown pieces ---- */

/** One table cell: one line, pipes escaped, a dash for nothing. */
function clean(value: unknown): string {
  if (value === null || value === undefined) return DASH;
  const text = String(value)
    .replace(/\s*\r?\n\s*/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
  return text === "" ? DASH : text;
}

function table(head: string[], rows: unknown[][]): string {
  const line = (cells: unknown[]) => `| ${cells.map(clean).join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join(
    "\n",
  );
}

const section = (title: string, body: string | string[]) =>
  `## ${title}\n\n${Array.isArray(body) ? body.join("\n\n") : body}`;

const bullets = (items: [label: string, value: unknown][]) =>
  items.map(([label, value]) => `- ${label}: ${clean(value)}`).join("\n");

/** What a reader sees in a cell of a section row. */
function cellText(cell: Cell): string {
  if (cell.na) return DASH;
  switch (cell.kind) {
    case "chips":
      return cell.chips?.length ? cell.chips.join(", ") : DASH;
    case "yesno":
      return cell.text ?? (cell.yes ? "✓" : "✗");
    default:
      return cell.sub
        ? `${cell.text ?? DASH} (${cell.sub})`
        : (cell.text ?? DASH);
  }
}

/* ---- Pages ---- */

function pageHead(page: PageComparisonPageDto, t: Translate): string {
  const role =
    page.role === "own"
      ? t(`${A}roleOwn`)
      : t(`${A}roleRival`, { n: page.slot });
  return `${role} (${page.domain})`;
}

/** A table of rows of the sections: one column per page. */
function rowsTable(
  cmp: PageComparisonDto,
  rows: CompareRow[],
  t: Translate,
  label: (row: CompareRow) => string = (row) => row.label,
): string {
  return table(
    [t(`${A}feature`), ...cmp.pages.map((page) => pageHead(page, t))],
    rows.map((row) => [label(row), ...row.cells.map(cellText)]),
  );
}

const withSub = (row: CompareRow) =>
  row.sub ? `${row.label} (${row.sub})` : row.label;

const perPage = (
  cmp: PageComparisonDto,
  read: (page: PageComparisonPageDto) => unknown,
) => cmp.pages.map((page) => read(page));

/* ---- Sections ---- */

function overview(input: AgentTextInput, t: Translate, locale: string) {
  const { cmp } = input;
  const device = t(
    cmp.device === "mobile" ? "serp.device.mobile" : "serp.device.desktop",
  );
  return [
    ...(input.appUrl ? [t(`${A}source`, { url: input.appUrl })] : []),
    section(
      t(`${A}overview`),
      bullets([
        [t(`${A}keyword`), cmp.keyword],
        [t(`${A}device`), device],
        [
          t(`${A}market`),
          input.market ?? `${cmp.locationCode} · ${cmp.languageCode}`,
        ],
        [t(`${A}analysisDate`), formatDateTime(cmp.createdAt, locale)],
        [
          t(`${A}finishedAt`),
          cmp.finishedAt ? formatDateTime(cmp.finishedAt, locale) : null,
        ],
        [
          t(`${A}serpDate`),
          cmp.serpDate ? formatIsoDay(cmp.serpDate, locale) : null,
        ],
        [t(`${A}analysisStatus`), t(`${A}statusValue.${cmp.status}`)],
      ]),
    ),
  ];
}

function pagesSection(cmp: PageComparisonDto, t: Translate) {
  const rank = (page: PageComparisonPageDto) =>
    page.serp?.rank === null || page.serp?.rank === undefined
      ? t(`${NS}notTop20`)
      : t(`${NS}rank`, { n: page.serp.rank });
  const status = (page: PageComparisonPageDto) => {
    const reason = page.statusReason
      ? ` (${t(`${A}reason`, { reason: page.statusReason })})`
      : "";
    return `${t(`${A}pageStatusValue.${page.status}`)}${reason}`;
  };
  const head = [t(`${A}feature`), ...cmp.pages.map((p) => pageHead(p, t))];
  const rows: [string, unknown[]][] = [
    [
      t(`${A}role`),
      cmp.pages.map((p) =>
        p.role === "own" ? t(`${A}roleOwn`) : t(`${A}roleRival`, { n: p.slot }),
      ),
    ],
    [t(`${A}domain`), perPage(cmp, (p) => p.domain)],
    [t(`${A}url`), perPage(cmp, (p) => p.url)],
    [
      t(`${A}finalUrl`),
      perPage(cmp, (p) =>
        p.finalUrl && p.finalUrl !== p.url ? p.finalUrl : null,
      ),
    ],
    [t(`${A}serpRank`), perPage(cmp, rank)],
    [t(`${A}pageStatus`), perPage(cmp, status)],
    [t(`${A}httpStatus`), perPage(cmp, (p) => p.httpStatus)],
    [t(`${A}scoreTotal`), perPage(cmp, (p) => p.score?.total)],
  ];
  const problems = cmp.pages.flatMap((page) => {
    const problem = pageProblem(page);
    return problem ? [`- ${t(problem.key, problem.params)} ${page.url}`] : [];
  });
  return section(t(`${A}pages`), [
    table(
      head,
      rows.map(([label, cells]) => [label, ...cells]),
    ),
    ...(problems.length ? [problems.join("\n")] : []),
  ]);
}

function scoreSection(cmp: PageComparisonDto, t: Translate) {
  const rows = buildScoreRows(cmp, t);
  const table1 = table(
    [t(`${A}feature`), ...cmp.pages.map((page) => pageHead(page, t))],
    [
      [t(`${A}scoreTotal`), ...perPage(cmp, (page) => page.score?.total)],
      [
        t(`${A}scoreRaw`),
        ...perPage(cmp, (page) =>
          page.score ? `${page.score.rawPoints}/${page.score.max}` : null,
        ),
      ],
      ...rows.map((row) => [withSub(row), ...row.cells.map(cellText)]),
    ],
  );
  /* The single checks behind the points, per area. */
  const checkRows = SCORE_AREA_KEYS.flatMap((area) => {
    const ids = new Set<string>();
    for (const page of cmp.pages) {
      page.score?.areas
        .find((entry) => entry.key === area)
        ?.checks.forEach((check) => ids.add(check.id));
    }
    return [...ids].map((id) => [
      t(gapAreaTitleKey(area)),
      id,
      ...cmp.pages.map((page) => {
        const check = page.score?.areas
          .find((entry) => entry.key === area)
          ?.checks.find((entry) => entry.id === id);
        return check ? `${check.points}/${check.max}` : null;
      }),
    ]);
  });
  return section(t(`${NS}sections.score`), [
    table1,
    ...(checkRows.length
      ? [
          `### ${t(`${A}scoreChecks`)}`,
          table(
            [
              t(`${A}area`),
              t(`${A}check`),
              ...cmp.pages.map((p) => pageHead(p, t)),
            ],
            checkRows,
          ),
        ]
      : []),
  ]);
}

function gapsSection(input: AgentTextInput, t: Translate, locale: string) {
  const { cmp } = input;
  if (cmp.derived.gaps.length === 0) return null;
  const rows = buildGapRows(cmp, t, locale);
  return section(
    t(`${NS}sections.gaps`),
    table(
      [
        t(`${A}feature`),
        t(`${A}area`),
        t(`${A}pointsLost`),
        ...cmp.pages.map((page) => pageHead(page, t)),
        t(`${A}measure`),
      ],
      rows.map((row, index) => {
        const gap = cmp.derived.gaps[index]!;
        const measure = input.measures?.[gap.key];
        return [
          row.label,
          row.sub,
          gap.pointsLost,
          ...row.cells.map(cellText),
          measure
            ? `${measure.title} (${t(`measures.status.${measure.status}`)})`
            : t(`${A}measureNone`),
        ];
      }),
    ),
  );
}

function positionSection(input: AgentTextInput, t: Translate, locale: string) {
  const { cmp, positions } = input;
  if (!positions) {
    return section(t(`${NS}sections.position`), t(`${A}positionNotLoaded`));
  }
  if (positions.weeks.length === 0) return null;
  const series = positions.series;
  const name = (slot: number) => {
    const page = cmp.pages.find((entry) => entry.slot === slot);
    return page ? pageHead(page, t) : `#${slot}`;
  };
  return section(
    t(`${NS}sections.position`),
    table(
      [t(`${A}positionWeek`), ...series.map((entry) => name(entry.slot))],
      positions.weeks.map((week, index) => [
        formatIsoDay(week, locale),
        ...series.map((entry) => entry.ranks[index] ?? null),
      ]),
    ),
  );
}

function searchSection(cmp: PageComparisonDto, t: Translate, locale: string) {
  const head = [t(`${A}feature`), ...cmp.pages.map((p) => pageHead(p, t))];
  const texts: [string, (p: PageComparisonPageDto) => unknown][] = [
    [t(`${A}serpTitle`), (p) => p.serp?.title],
    [t(`${A}serpDescription`), (p) => p.serp?.description],
    [t(`${A}pageTitle`), (p) => p.signals?.search.title || null],
    [
      t(`${A}metaDescription`),
      (p) => p.signals?.search.metaDescription || null,
    ],
    [t(`${A}canonical`), (p) => p.signals?.search.canonical || null],
    [
      t(`${A}notIndexable`),
      (p) => p.signals?.search.notIndexableReasons.join(", ") || null,
    ],
    [
      t(`${A}redirects`),
      (p) =>
        p.signals
          ? formatCount(p.signals.transport.redirectCount, locale)
          : null,
    ],
    [
      t(`${A}rendered`),
      (p) => (p.signals ? t(`${NS}${p.rendered ? "yes" : "no"}`) : null),
    ],
  ];
  const features = cmp.serp?.features ?? [];
  const questions = [
    ...new Set([
      ...(cmp.serp?.paaQuestions ?? []),
      ...cmp.pages.flatMap(
        (p) => p.signals?.content.paa.questions.map((q) => q.question) ?? [],
      ),
    ]),
  ];
  return section(t(`${NS}sections.search`), [
    rowsTable(cmp, buildSearchRows(cmp, t, locale), t),
    `### ${t(`${A}searchTexts`)}`,
    table(
      head,
      texts.map(([label, read]) => [label, ...perPage(cmp, read)]),
    ),
    bullets([[t(`${A}serpFeatures`), features.join(", ") || t(`${A}none`)]]),
    ...(questions.length
      ? [
          `### ${t(`${A}paaQuestions`)}`,
          table(
            [
              t(`${A}paaQuestions`),
              ...cmp.pages.map(
                (p) => `${pageHead(p, t)}: ${t(`${A}paaHeading`)}`,
              ),
            ],
            questions.map((question) => [
              question,
              ...cmp.pages.map(
                (page) =>
                  page.signals?.content.paa.questions.find(
                    (entry) => entry.question === question,
                  )?.heading ?? null,
              ),
            ]),
          ),
        ]
      : []),
  ]);
}

function contentSection(cmp: PageComparisonDto, t: Translate, locale: string) {
  return section(
    t(`${NS}sections.content`),
    rowsTable(cmp, buildContentRows(cmp, t, locale), t),
  );
}

function headingsSection(cmp: PageComparisonDto, t: Translate, locale: string) {
  const outlines = cmp.pages.map((page) => {
    const outline = page.signals?.headings.outline;
    const lines = outline
      ? outline.map(
          (entry) =>
            `${"  ".repeat(entry.level - 1)}- H${entry.level}: ${clean(entry.text)}`,
        )
      : [DASH];
    return `#### ${pageHead(page, t)}\n\n${lines.join("\n")}`;
  });
  const missing = cmp.derived.missingSections.map((entry) => {
    const who = entry.rivalSlots
      .map((slot) => cmp.pages.find((page) => page.slot === slot)?.domain)
      .filter(Boolean)
      .join(", ");
    return `- ${clean(entry.text)} (${who || DASH})`;
  });
  const sub = cmp.pages.map((page) => {
    const level = page.signals?.headings.keywordInSubheadings;
    return level ? t(`${NS}match.${level}`) : null;
  });
  return section(t(`${NS}sections.headings`), [
    table(
      [t(`${A}feature`), ...cmp.pages.map((p) => pageHead(p, t))],
      [
        ...buildHeadingRows(cmp, t, locale).map((row) => [
          row.label,
          ...row.cells.map(cellText),
        ]),
        [t(`${A}keywordInSubheadings`), ...sub],
      ],
    ),
    `### ${t(`${A}outline`)}`,
    ...outlines,
    ...(missing.length
      ? [`### ${t(`${A}missingSections`)}`, missing.join("\n")]
      : []),
  ]);
}

function termTable(
  cmp: PageComparisonDto,
  mode: "words" | "pairs",
  t: Translate,
  locale: string,
) {
  const rows = cmp.derived.terms[mode];
  if (rows.length === 0) return [];
  const total = cmp.derived.terms.totalTerms[mode];
  const cutoff = (index: number) => {
    const terms = cmp.pages[index]?.signals?.terms;
    return (mode === "words" ? terms?.wordsCutoff : terms?.pairsCutoff) ?? 2;
  };
  const missingCount = cmp.derived.missingTermCounts[mode];
  return [
    `### ${t(mode === "words" ? `${A}termsWords` : `${A}termsPairs`)}`,
    `${t(`${A}termsCount`, { n: formatCount(total, locale) })}, ${t(`${A}termsMissingCount`, { n: formatCount(missingCount, locale) })}`,
    table(
      [
        mode === "words" ? t(`${NS}terms.words`) : t(`${NS}terms.pairs`),
        ...cmp.pages.map((page) => pageHead(page, t)),
        t(`${A}termsMissing`),
      ],
      rows.map((row) => [
        row.term,
        ...cmp.pages.map((_, index) => {
          const count = row.counts[index];
          if (count === null || count === undefined) return null;
          if (row.belowCutoff[index]) {
            return t(`${A}termsBelow`, { n: cutoff(index) });
          }
          const per = row.per1000[index];
          return per === null || per === undefined
            ? formatCount(count, locale)
            : `${formatCount(count, locale)} (${formatCount(Math.round(per), locale)})`;
        }),
        t(`${NS}${row.missingForOwn ? "yes" : "no"}`),
      ]),
    ),
  ];
}

function termsSection(cmp: PageComparisonDto, t: Translate, locale: string) {
  return section(t(`${NS}sections.terms`), [
    t(`${A}termsLegend`),
    bullets([
      [
        t(`${A}termsTotal`),
        cmp.pages
          .map((page) =>
            page.signals
              ? `${page.domain} ${formatCount(page.signals.terms.wordTotal, locale)}`
              : `${page.domain} ${DASH}`,
          )
          .join(", "),
      ],
    ]),
    ...termTable(cmp, "words", t, locale),
    ...termTable(cmp, "pairs", t, locale),
  ]);
}

function lighthouseSection(
  cmp: PageComparisonDto,
  t: Translate,
  locale: string,
) {
  const hint = lighthouseHint(cmp, t);
  const lab = (page: PageComparisonPageDto) => page.lighthouse;
  const device =
    cmp.device === "mobile"
      ? `${NS}lighthouse.mobile`
      : `${NS}lighthouse.desktop`;
  return section(t(`${NS}sections.lighthouse`), [
    `${hint ? `${hint} · ` : ""}${t(device)}`,
    rowsTable(cmp, buildLighthouseRows(cmp, t, locale), t, (row) =>
      row.sub ? `${row.label} (${row.sub})` : row.label,
    ),
    table(
      [t(`${A}feature`), ...cmp.pages.map((p) => pageHead(p, t))],
      [
        [
          t(`${A}lighthouseRuns`),
          ...perPage(cmp, (p) =>
            lab(p)
              ? t(`${A}lighthouseRunsValue`, {
                  ok: lab(p)!.runsOk,
                  total: lab(p)!.runsRequested,
                })
              : t(`${A}lighthouseNone`),
          ),
        ],
        [
          t(`${A}lighthouseVersion`),
          ...perPage(cmp, (p) => lab(p)?.lighthouseVersion),
        ],
        [t(`${A}lighthouseError`), ...perPage(cmp, (p) => lab(p)?.error)],
        [
          t(`${A}lighthouseAt`),
          ...perPage(cmp, (p) =>
            lab(p) ? formatDateTime(lab(p)!.measuredAt, locale) : null,
          ),
        ],
      ],
    ),
  ]);
}

function trustSection(cmp: PageComparisonDto, t: Translate, locale: string) {
  return section(
    t(`${NS}sections.trust`),
    rowsTable(cmp, buildTrustRows(cmp, t, locale), t),
  );
}

function linksSection(cmp: PageComparisonDto, t: Translate, locale: string) {
  const own = ["referringDomains", "backlinks"];
  const rows = buildLinksRows(cmp, t, locale).filter(
    (row) => !own.includes(row.key),
  );
  const internalInContent = [
    t(`${A}internalInContent`),
    ...perPage(cmp, (p) =>
      p.signals ? formatCount(p.signals.links.internalInContent, locale) : null,
    ),
  ];
  const read = cmp.pages.some((page) => page.backlinks !== null);
  const num = (value: number | null | undefined) =>
    typeof value === "number" ? formatCount(value, locale) : null;
  const backlinks = read
    ? table(
        [t(`${A}backlinks`), ...cmp.pages.map((p) => pageHead(p, t))],
        [
          [
            t(`${A}found`),
            ...perPage(
              cmp,
              (p) =>
                p.backlinks && t(`${NS}${p.backlinks.found ? "yes" : "no"}`),
            ),
          ],
          [
            t(`${NS}links.domains`),
            ...perPage(cmp, (p) =>
              p.backlinks?.found ? num(p.backlinks.referringDomains) : null,
            ),
          ],
          [
            t(`${NS}links.backlinks`),
            ...perPage(cmp, (p) =>
              p.backlinks?.found ? num(p.backlinks.backlinks) : null,
            ),
          ],
          [
            t(`${A}referringPages`),
            ...perPage(cmp, (p) =>
              p.backlinks?.found ? num(p.backlinks.referringPages) : null,
            ),
          ],
          [
            t(`${A}rank`),
            ...perPage(cmp, (p) =>
              p.backlinks?.found ? num(p.backlinks.rank) : null,
            ),
          ],
          [
            t(`${A}spam`),
            ...perPage(cmp, (p) =>
              p.backlinks?.found ? num(p.backlinks.spamScore) : null,
            ),
          ],
          [
            t(`${A}readAt`),
            ...perPage(cmp, (p) =>
              p.backlinks
                ? formatDateTime(p.backlinks.fetchedAt, locale)
                : null,
            ),
          ],
          [
            t(`${A}cached`),
            ...perPage(
              cmp,
              (p) =>
                p.backlinks && t(`${NS}${p.backlinks.cached ? "yes" : "no"}`),
            ),
          ],
          [t(`${A}reads`), ...perPage(cmp, (p) => num(p.backlinks?.readCount))],
          [
            t(`${A}cost`),
            ...perPage(cmp, (p) => formatUsd(p.backlinks?.costUsd, locale)),
          ],
        ],
      )
    : t(`${A}backlinksNone`);
  return section(t(`${NS}sections.links`), [
    table(
      [t(`${A}feature`), ...cmp.pages.map((p) => pageHead(p, t))],
      [
        ...rows.map((row) => [row.label, ...row.cells.map(cellText)]),
        internalInContent,
      ],
    ),
    backlinks,
  ]);
}

/** The analysis as Markdown. Every page and every section of the screen is in it. */
export function buildAgentText(input: AgentTextInput, t: Translate): string {
  const { cmp } = input;
  const locale = input.locale ?? "de";
  const rivals = cmp.pages.filter((page) => page.role !== "own").length;
  const head = [
    `# ${t(`${A}heading`, { keyword: cmp.keyword })}`,
    [
      t(`${A}context`, { keyword: cmp.keyword, n: rivals }, rivals),
      t(`${A}contextScore`),
      t(`${A}contextTables`),
    ].join(" "),
    ...overview(input, t, locale),
    pagesSection(cmp, t),
  ];
  /* A failed analysis has no sections, as on the screen. */
  const body =
    cmp.status === "failed"
      ? []
      : [
          scoreSection(cmp, t),
          gapsSection(input, t, locale),
          positionSection(input, t, locale),
          searchSection(cmp, t, locale),
          contentSection(cmp, t, locale),
          headingsSection(cmp, t, locale),
          termsSection(cmp, t, locale),
          lighthouseSection(cmp, t, locale),
          trustSection(cmp, t, locale),
          linksSection(cmp, t, locale),
        ];
  return `${[...head, ...body].filter((part) => part !== null).join("\n\n")}\n`;
}
