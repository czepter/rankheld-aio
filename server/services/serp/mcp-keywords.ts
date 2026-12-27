import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import {
  getLocationByCode,
  listCountries,
  listLanguages,
  searchLocations,
} from "#server/services/dataforseo/reference-data";
import { assertAddKeywordsAffordable } from "#server/services/serp/add-spend";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import {
  createTrackedKeywords,
  type CreateTrackedKeywordsResult,
} from "#server/services/serp/keyword-units";
import {
  buildTrackedKeywordDtos,
  pickLatestTwo,
} from "#server/services/serp/list";
import { resolveTrackingInput } from "#server/services/serp/tracking-defaults";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

export type McpSerpLocationSearchInput = {
  countryIsoCode?: string;
  query?: string;
};

/**
 * Without a country: the countries (optionally filtered by name or ISO code)
 * plus all languages. With one: its regions and cities matching `query`.
 */
export async function searchSerpLocationsForMcp(
  input: McpSerpLocationSearchInput,
) {
  const query = input.query?.trim() ?? "";

  if (input.countryIsoCode) {
    const locations = await searchLocations(
      input.countryIsoCode.toUpperCase(),
      query,
    );
    return { locations };
  }

  const needle = query.toLowerCase();
  const [countries, languages] = await Promise.all([
    listCountries(),
    listLanguages(),
  ]);
  return {
    locations: countries.filter(
      (country) =>
        !needle ||
        country.locationName.toLowerCase().includes(needle) ||
        country.countryIsoCode.toLowerCase() === needle,
    ),
    languages,
  };
}

export async function listSerpKeywordsForMcp(input: {
  userId: string;
  projectCuid: string;
}) {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );
  const built = await buildTrackedKeywordDtos(
    project.id,
    projectDomain(project.rootUrl ?? ""),
    {
      sinceDate: serpRankingRepo.recentRankingsLowerBound(),
      pick: () => pickLatestTwo,
      includeCompetitors: false,
      includePages: false,
      includeVolumes: false,
    },
  );

  return {
    keywords: built.map(({ dto: k }) => ({
      trackedKeywordCuid: k.id,
      keyword: k.keyword,
      locationCode: k.locationCode,
      locationName: k.locationName,
      languageCode: k.languageCode,
      device: k.device,
      fetchFrequency: k.fetchFrequency,
      active: k.active,
      position: k.position,
      positionUnknown: k.positionUnknown,
      checkedDepth: k.checkedDepth,
      targetPageUrl: k.targetPageUrl,
      groupName: k.groupName,
    })),
  };
}

export type McpAddSerpKeywordsInput = {
  userId: string;
  projectCuid: string;
  keywords: string[];
  locationCode?: number;
  languageCode?: string;
  fetchFrequency?: SerpFetchFrequency;
  /** Refuse when the estimated worst case is above this amount. */
  maxCostUsd?: number;
};

export type McpAddSerpKeywordsResult =
  | { status: "unknown_location_code"; locationCode: number }
  | { status: "unknown_language_code"; languageCode: string }
  | {
      status: "added";
      projectId: number;
      result: CreateTrackedKeywordsResult;
      unit: {
        locationCode: number;
        locationName: string | null;
        languageCode: string;
        device: SerpKeywordDevice;
        fetchFrequency: SerpFetchFrequency;
      };
    };

/**
 * Where and how to search, for MCP calls that cost money. Unlike the UI, which
 * can only send codes from its pickers, an MCP client can send any code, so
 * explicit ones are checked against the reference lists before anything is
 * billed.
 */
export async function resolveMcpSerpUnit(
  project: Awaited<ReturnType<typeof requireProjectAccess>>,
  input: Pick<
    McpAddSerpKeywordsInput,
    "locationCode" | "languageCode" | "fetchFrequency"
  >,
) {
  let location: DataForSeoLocationDto | null = null;
  if (input.locationCode !== undefined) {
    location = await getLocationByCode(input.locationCode);
    if (!location) {
      return {
        status: "unknown_location_code" as const,
        locationCode: input.locationCode,
      };
    }
  }

  if (input.languageCode !== undefined) {
    const languages = await listLanguages();
    if (!languages.some((l) => l.languageCode === input.languageCode)) {
      return {
        status: "unknown_language_code" as const,
        languageCode: input.languageCode,
      };
    }
  }

  // Picking another location brings its language along, as in the UI's
  // location picker. Everything left out follows the same chain as the web
  // UI's add: project default, then the owner's account default, then system.
  const owner = {
    userId: project.userId,
    defaultSerpLocationCode: project.defaultSerpLocationCode,
    defaultSerpLanguageCode: project.defaultSerpLanguageCode,
  };
  const baseline = await resolveTrackingInput(owner);
  const otherLocation =
    location && location.locationCode !== baseline.unit.locationCode
      ? location
      : null;

  const { unit, fetchFrequency } = await resolveTrackingInput(owner, {
    locationCode: input.locationCode,
    languageCode: input.languageCode ?? otherLocation?.defaultLanguageCode,
    fetchFrequency: input.fetchFrequency,
  });

  return { status: "ok" as const, unit, fetchFrequency, location };
}

/** Same write as the web UI's "add keywords". */
export async function addSerpKeywordsForMcp(
  input: McpAddSerpKeywordsInput,
): Promise<McpAddSerpKeywordsResult> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.spend",
  );
  const resolved = await resolveMcpSerpUnit(project, input);
  if (resolved.status !== "ok") return resolved;
  const { unit, fetchFrequency } = resolved;
  let { location } = resolved;

  // Same up-front check as the web route: the first measurement runs in a
  // queue job, so this is the only moment to refuse. It counts as ad hoc
  // spend (stops at 90 % of a limit), not as scheduled.
  await assertAddKeywordsAffordable(
    project,
    {
      keywords: input.keywords,
      fetchFrequency,
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
    },
    input.maxCostUsd,
  );

  const result = await createTrackedKeywords(project.id, input.keywords, {
    ...unit,
    fetchFrequency,
  });

  location ??= await getLocationByCode(unit.locationCode);

  return {
    status: "added",
    projectId: project.id,
    result,
    unit: {
      ...unit,
      locationName: location?.locationName ?? null,
      fetchFrequency,
    },
  };
}
