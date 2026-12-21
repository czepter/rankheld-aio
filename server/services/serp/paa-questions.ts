import * as projectRepo from "#server/repositories/project.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import type { SerpPaaSource } from "~~/shared/types/serp-rankings";
import { isOwnSerpSource } from "~~/shared/utils/own-profiles";
import { projectDomain } from "./constants";
import { toFeatureItems } from "./ranking-shapes";

export type PaaKeyword = {
  trackedKeywordCuid: string;
  keyword: string;
  device: string;
  locationCode: number;
  languageCode: string;
};

export type PaaSource = {
  domain: string | null;
  url: string | null;
  title: string | null;
};

export type PaaQuestion = {
  question: string;
  keywords: PaaKeyword[];
  /** Measurements (one per keyword and day) that showed the question. */
  timesSeen: number;
  firstSeen: string;
  lastSeen: string;
  /** Latest known answering page; null when no measurement named one. */
  source: PaaSource | null;
  /** Whether that page is the project's; null when the source is unknown. */
  ownSource: boolean | null;
  /** Latest answer text Google showed; null when the question was never opened. */
  answer: string | null;
  /** Answering pages beyond `source` from the latest measurement that named any. */
  otherSources: SerpPaaSource[];
};

export type PaaDay = {
  serpKeywordId: number;
  date: string;
  featureItems: unknown;
};

const questionKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*\?+$/, "");

/** One entry per distinct question, the most widespread first. */
export function collectPaaQuestions(
  days: readonly PaaDay[],
  keywordsByUnit: ReadonlyMap<number, PaaKeyword>,
  isOwn: (source: PaaSource) => boolean,
): PaaQuestion[] {
  type Entry = Omit<PaaQuestion, "keywords" | "ownSource"> & {
    keywords: Map<string, PaaKeyword>;
    seen: Set<string>;
  };
  const entries = new Map<string, Entry>();

  const oldestFirst = [...days].sort((a, b) => a.date.localeCompare(b.date));
  for (const day of oldestFirst) {
    const keyword = keywordsByUnit.get(day.serpKeywordId);
    if (!keyword) continue;

    for (const item of toFeatureItems(day.featureItems)) {
      if (item.type !== "people_also_ask") continue;
      const text = item.question?.trim();
      if (!text) continue;

      const key = questionKey(text);
      let entry = entries.get(key);
      if (!entry) {
        entry = {
          question: text,
          keywords: new Map(),
          seen: new Set(),
          timesSeen: 0,
          firstSeen: day.date,
          lastSeen: day.date,
          source: null,
          answer: null,
          otherSources: [],
        };
        entries.set(key, entry);
      }

      entry.question = text;
      entry.lastSeen = day.date;
      entry.keywords.set(keyword.trackedKeywordCuid, keyword);
      entry.seen.add(`${day.serpKeywordId}:${day.date}`);
      entry.timesSeen = entry.seen.size;
      if (item.domain || item.url) {
        entry.source = {
          domain: item.domain,
          url: item.url,
          title: item.title,
        };
        entry.otherSources = item.otherSources ?? [];
      }
      if (item.description) entry.answer = item.description;
    }
  }

  return [...entries.values()]
    .map(({ seen: _seen, keywords, ...entry }) => ({
      ...entry,
      keywords: [...keywords.values()],
      ownSource: entry.source ? isOwn(entry.source) : null,
    }))
    .sort(
      (a, b) =>
        b.keywords.length - a.keywords.length ||
        b.timesSeen - a.timesSeen ||
        b.lastSeen.localeCompare(a.lastSeen) ||
        a.question.localeCompare(b.question),
    );
}

/**
 * The "people also ask" questions stored for a project's tracked keywords, or
 * for one of them. Reads measurements only: nothing new is fetched.
 */
export async function listPaaQuestionsForMcp(input: {
  userId: string;
  projectCuid: string;
  trackedKeywordCuid?: string;
  from: string;
  to: string;
  limit: number;
}) {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );

  const all = await trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(
    project.id,
  );
  const tracked = input.trackedKeywordCuid
    ? all.filter((row) => row.cuid === input.trackedKeywordCuid)
    : all;
  // An id of another project and an unknown one get the same answer.
  if (input.trackedKeywordCuid && tracked.length === 0) {
    return { status: "not_found" as const };
  }
  const unitIds = tracked.map((row) => row.serpKeywordId);

  const [units, days, ownProfiles] = await Promise.all([
    serpKeywordRepo.findByIds(unitIds),
    serpRankingRepo.listFeatureItemsBySerpKeywordIdsInRange(
      unitIds,
      input.from,
      input.to,
      project.id,
    ),
    projectRepo.findOwnProfileUrlsById(project.id),
  ]);

  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const keywordsByUnit = new Map<number, PaaKeyword>();
  for (const row of tracked) {
    const unit = unitById.get(row.serpKeywordId);
    if (!unit) continue;
    keywordsByUnit.set(row.serpKeywordId, {
      trackedKeywordCuid: row.cuid,
      keyword: row.keyword,
      device: unit.device,
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
    });
  }

  const domain = projectDomain(project.rootUrl ?? "");
  const questions = collectPaaQuestions(days, keywordsByUnit, (source) =>
    isOwnSerpSource(source, domain, ownProfiles),
  );

  return {
    keywordsMeasured: new Set(days.map((day) => day.serpKeywordId)).size,
    totalQuestions: questions.length,
    questions: questions.slice(0, input.limit),
  };
}
