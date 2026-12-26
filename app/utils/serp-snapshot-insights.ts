/* What a SERP snapshot says beyond its organic list: the local pack, ads, the
   AI overview, questions and related searches. Pure functions; a value the
   data does not have is left out, never shown as zero. */
import { isOwnBlockItem } from "~~/shared/utils/serp-blocks";
import type {
  KeywordCompetitor,
  SerpFeatureItem,
  SerpSnapshot,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { localeNumber } from "~~/shared/utils/locale-tag";

type Translate = (
  key: string,
  params?: Record<string, unknown>,
  plural?: number,
) => string;

export type DomainMatchers = {
  isOwn: (domain: string | null | undefined) => boolean;
  competitor: (domain: string | null | undefined) => KeywordCompetitor | null;
};

const decimal = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const integer = localeNumber({ maximumFractionDigits: 0 });

/** Page position of the first organic result (`rank` 1, or the lowest). */
export function firstOrganicPosition(snapshot: SerpSnapshot): number | null {
  let first: SerpSnapshot["items"][number] | null = null;
  for (const item of snapshot.items) {
    if (!first || item.rank < first.rank) first = item;
  }
  if (!first) return null;
  return first.rankAbsolute ?? first.rank;
}

const ofType = (snapshot: SerpSnapshot, type: SerpFeatureItem["type"]) =>
  snapshot.featureItems.filter((item) => item.type === type);

const average = (values: number[]) =>
  values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;

/* ── Local pack ──────────────────────────────────────────────────────── */

export type LocalPackSummary = {
  entries: number;
  /** False when we could not have been recognised: no business name. */
  known: boolean;
  /** The own business's place inside the pack, when it is in. */
  ownPlace: number | null;
  inPack: boolean;
  /** Entries above organic #1; null when a position is unknown. */
  beforeFirst: number | null;
  avgRating: number | null;
  avgVotes: number | null;
  competitors: number;
};

export function summarizeLocalPack(
  snapshot: SerpSnapshot,
  matchers: DomainMatchers,
  /** Local pack entries link to Google only; the name is what finds us. */
  businessName?: string | null,
): LocalPackSummary | null {
  const entries = ofType(snapshot, "local_pack");
  if (entries.length === 0) return null;

  const identity = {
    domain: snapshot.ownDomain,
    profileUrls: [],
    businessName: businessName ?? null,
  };
  const own = entries.find(
    (entry) => matchers.isOwn(entry.domain) || isOwnBlockItem(entry, identity),
  );
  const first = firstOrganicPosition(snapshot);
  const positioned = entries.filter(
    (entry) => typeof entry.blockRankAbsolute === "number",
  );
  const beforeFirst =
    first === null || positioned.length === 0
      ? null
      : positioned.filter((entry) => entry.blockRankAbsolute! < first).length;
  const rated = entries.flatMap((entry) =>
    entry.rating ? [entry.rating] : [],
  );
  const competitors = new Set<string>();
  for (const entry of entries) {
    const match = matchers.competitor(entry.domain);
    if (match) competitors.add(match.domain);
  }

  return {
    entries: entries.length,
    inPack: Boolean(own),
    known: Boolean(own) || businessName !== null,
    ownPlace: own?.rank ?? null,
    beforeFirst,
    avgRating: average(rated.map((rating) => rating.value)),
    avgVotes: average(rated.map((rating) => rating.votesCount)),
    competitors: competitors.size,
  };
}

/** The bold head and the figures behind it. */
export function localPackSentence(
  t: Translate,
  summary: LocalPackSummary,
  locale = "de",
) {
  const head = summary.inPack
    ? summary.ownPlace === null
      ? t("serp.detail.localPack.in")
      : t("serp.detail.localPack.inAt", { place: summary.ownPlace })
    : t(
        summary.known
          ? "serp.detail.localPack.out"
          : "serp.detail.localPack.unknown",
      );

  let figures = t(
    "serp.detail.localPack.entries",
    { count: summary.entries },
    summary.entries,
  );
  if (summary.beforeFirst !== null) {
    figures += t("serp.detail.localPack.beforeFirst", {
      count: summary.beforeFirst,
    });
  }
  if (summary.avgRating !== null) {
    figures += t("serp.detail.localPack.rating", {
      rating: decimal(summary.avgRating, locale),
    });
    if (summary.avgVotes !== null) {
      figures += t("serp.detail.localPack.votes", {
        votes: integer(summary.avgVotes, locale),
      });
    }
  }
  figures += ".";
  const rest = [
    figures,
    summary.competitors > 0
      ? t(
          "serp.detail.localPack.competitors",
          { count: summary.competitors },
          summary.competitors,
        )
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    head,
    rest,
    tone: summary.inPack ? ("ok" as const) : ("warn" as const),
  };
}

/* ── Ads ─────────────────────────────────────────────────────────────── */

export type AdsSummary = {
  /** False for rows measured before ads were stored. */
  hasDetails: boolean;
  placement: "top" | "bottom";
  count: number;
  domains: string[];
  competitors: number;
};

/**
 * One summary per side of the organic list the ads sit on, top first. A day
 * can carry ads above and below; each block counts only its own. Ads without
 * a known position count as the usual top ones.
 */
export function summarizeAds(
  snapshot: SerpSnapshot,
  matchers: DomainMatchers,
): AdsSummary[] {
  if (!snapshot.adsPresent) return [];
  const ads = ofType(snapshot, "paid");
  if (ads.length === 0) {
    return [
      {
        hasDetails: false,
        placement: "top",
        count: 0,
        domains: [],
        competitors: 0,
      },
    ];
  }
  const first = firstOrganicPosition(snapshot);
  const isBelow = (ad: SerpFeatureItem) =>
    first !== null &&
    typeof ad.blockRankAbsolute === "number" &&
    ad.blockRankAbsolute > first;

  const summaries: AdsSummary[] = [];
  for (const placement of ["top", "bottom"] as const) {
    const side = ads.filter((ad) => isBelow(ad) === (placement === "bottom"));
    if (side.length === 0) continue;
    const domains: string[] = [];
    const competitors = new Set<string>();
    for (const ad of side) {
      if (ad.domain && !domains.includes(ad.domain)) domains.push(ad.domain);
      const match = matchers.competitor(ad.domain);
      if (match) competitors.add(match.domain);
    }
    summaries.push({
      hasDetails: true,
      placement,
      count: side.length,
      domains,
      competitors: competitors.size,
    });
  }
  return summaries;
}

/* ── AI overview ─────────────────────────────────────────────────────── */

export type AiOverviewPage = {
  /** Null for a citation without a web link. */
  url: string | null;
  title: string | null;
  /** The text of the page the answer was built from. */
  passage: string | null;
  /** Organic position of exactly this page on the same SERP. */
  position: number | null;
};

export type AiOverviewSource = {
  /** Without "www."; the title for a citation that names no domain. */
  domain: string;
  own: boolean;
  competitor: boolean;
  /** An entry Google shows from its own data, not a website. */
  googleEntry: boolean;
  pages: AiOverviewPage[];
  /** Best organic position among the cited pages. */
  position: number | null;
};

export type AiOverviewAnswerPart = {
  title: string | null;
  text: string;
  sources: Array<{ source: AiOverviewSource; page: AiOverviewPage }>;
};

export type AiOverviewSummary = {
  /** Competitors first, otherwise in citation order. */
  sources: AiOverviewSource[];
  citesOwn: boolean;
  parts: AiOverviewAnswerPart[];
  /** The project's best organic result, to compare when it is not cited. */
  ownResult: { domain: string; page: AiOverviewPage } | null;
};

const bareDomain = (domain: string) =>
  domain.toLowerCase().replace(/^www\./, "");

const webUrl = (url: string | null) =>
  url && /^https?:\/\//i.test(url) ? url : null;

/* The same page, with or without "www.", trailing slash or text fragment. */
const pageKey = (url: string) =>
  url
    .replace(/#.*$/, "")
    .replace(/^https?:\/\/(www\.)?/i, "")
    .replace(/\/$/, "");

const isGoogleEntry = (url: string | null) =>
  url !== null &&
  /^https?:\/\/(www\.)?google\.[a-z.]+\/searchviewer\//i.test(url);

const best = (positions: Array<number | null>) => {
  const known = positions.filter((value): value is number => value !== null);
  return known.length > 0 ? Math.min(...known) : null;
};

export function summarizeAiOverview(
  snapshot: SerpSnapshot,
  matchers: DomainMatchers,
): AiOverviewSummary | null {
  const cited = ofType(snapshot, "ai_overview");
  if (cited.length === 0 && !snapshot.features.includes("ai_overview")) {
    return null;
  }

  const positions = new Map<string, number>();
  for (const item of snapshot.items) {
    const key = pageKey(item.url);
    const known = positions.get(key);
    if (known === undefined || item.rank < known) positions.set(key, item.rank);
  }

  const byDomain = new Map<string, AiOverviewSource>();
  const byUrl = new Map<
    string,
    { source: AiOverviewSource; page: AiOverviewPage }
  >();
  for (const item of cited) {
    const domain = item.domain ? bareDomain(item.domain) : item.title;
    if (!domain) continue;
    let source = byDomain.get(domain);
    if (!source) {
      source = {
        domain,
        own: matchers.isOwn(item.domain),
        competitor: matchers.competitor(item.domain) !== null,
        googleEntry: isGoogleEntry(item.url),
        pages: [],
        position: null,
      };
      byDomain.set(domain, source);
    }
    const url = webUrl(item.url);
    if (url && byUrl.has(url)) continue;
    const page: AiOverviewPage = {
      url,
      title: item.title,
      passage: item.passage ?? null,
      position: url ? (positions.get(pageKey(url)) ?? null) : null,
    };
    source.pages.push(page);
    source.position = best([source.position, page.position]);
    if (url) byUrl.set(url, { source, page });
  }

  const sources = [...byDomain.values()].sort(
    (a, b) => Number(b.competitor && !b.own) - Number(a.competitor && !a.own),
  );

  const parts = snapshot.aiOverviewSections.map((section) => {
    const named = new Map<string, AiOverviewAnswerPart["sources"][number]>();
    for (const url of section.sourceUrls) {
      const hit = byUrl.get(url);
      if (hit && !named.has(hit.source.domain)) {
        named.set(hit.source.domain, hit);
      }
    }
    return {
      title: section.title,
      text: section.text,
      sources: [...named.values()],
    };
  });

  const ownItem = snapshot.items
    .filter((item) => matchers.isOwn(item.domain))
    .sort((a, b) => a.rank - b.rank)[0];

  return {
    sources,
    citesOwn: sources.some((source) => source.own),
    parts,
    ownResult: ownItem
      ? {
          domain: bareDomain(ownItem.domain),
          page: {
            url: webUrl(ownItem.url),
            title: ownItem.title || null,
            passage: null,
            position: ownItem.rank,
          },
        }
      : null,
  };
}

/* ── Questions ───────────────────────────────────────────────────────── */

export type SerpQuestion = {
  question: string;
  source: string | null;
  own: boolean;
};

/** One entry per stored question; `isOwnSource` also knows own profiles. */
export function serpQuestions(
  snapshot: SerpSnapshot,
  isOwnSource: (item: SerpFeatureItem) => boolean,
): SerpQuestion[] {
  const seen = new Set<string>();
  const questions: SerpQuestion[] = [];
  for (const item of ofType(snapshot, "people_also_ask")) {
    const text = item.question?.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    questions.push({
      question: text,
      source: item.domain,
      own: isOwnSource(item),
    });
  }
  return questions;
}

/* ── Related searches ────────────────────────────────────────────────── */

export type RelatedSearch = {
  query: string;
  tracked: Pick<
    TrackedKeywordDto,
    "id" | "position" | "positionUnknown" | "checkedDepth"
  > | null;
};

type TrackedRow = Pick<
  TrackedKeywordDto,
  | "id"
  | "keyword"
  | "device"
  | "locationCode"
  | "languageCode"
  | "position"
  | "positionUnknown"
  | "checkedDepth"
>;

/**
 * The searches Google lists as related, each paired with the tracked keyword
 * of the same normalised text. Only desktop trackings count; among several
 * markets the one with this keyword's location and language wins.
 */
export function relatedSearches(
  snapshot: SerpSnapshot,
  tracked: readonly TrackedRow[],
  place: { locationCode: number; languageCode: string },
): RelatedSearch[] {
  const seen = new Set<string>();
  const out: RelatedSearch[] = [];
  for (const item of ofType(snapshot, "related_searches")) {
    const query = item.title?.trim();
    if (!query) continue;
    const key = normalizeProjectKeywordQuery(query);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const variants = tracked.filter(
      (row) =>
        row.device === "desktop" &&
        normalizeProjectKeywordQuery(row.keyword) === key,
    );
    const best =
      variants.find(
        (row) =>
          row.locationCode === place.locationCode &&
          row.languageCode === place.languageCode,
      ) ?? variants[0];
    out.push({
      query,
      tracked: best
        ? {
            id: best.id,
            position: best.position,
            positionUnknown: best.positionUnknown,
            checkedDepth: best.checkedDepth,
          }
        : null,
    });
  }
  return out;
}

/** Distinct own labels of the rows on the own domain or an own profile. */
export function ownHitLabels(
  hits: Array<{ profileLabel: string | null }>,
  websiteLabel: string,
): string[] {
  const labels: string[] = [];
  for (const hit of hits) {
    const label = hit.profileLabel ?? websiteLabel;
    if (!labels.includes(label)) labels.push(label);
  }
  /* The website reads first. */
  return labels.sort(
    (a, b) => Number(b === websiteLabel) - Number(a === websiteLabel),
  );
}

/* ── Movement ────────────────────────────────────────────────────────── */

/**
 * The depth the comparison stopped at, when the list goes deeper than that:
 * results below it carry no change and are never "new", so the line above the
 * list has to say how far it compared. Null when everything shown was compared.
 */
export function comparisonCutoff(snapshot: {
  previousMeasuredAt: string | null;
  comparedDepth: number | null;
  items: ReadonlyArray<{ rank: number }>;
}): number | null {
  const { previousMeasuredAt, comparedDepth, items } = snapshot;
  if (previousMeasuredAt === null || comparedDepth === null) return null;
  return items.some((item) => item.rank > comparedDepth) ? comparedDepth : null;
}

/**
 * Whether a result is new since the previous measurement. Below the depth the
 * previous list was checked to, nobody knows.
 */
export function isNewResult(
  url: string,
  rank: number,
  previousUrls: { has: (url: string) => boolean },
  comparedDepth: number | null,
): boolean {
  if (comparedDepth !== null && rank > comparedDepth) return false;
  return !previousUrls.has(url);
}
