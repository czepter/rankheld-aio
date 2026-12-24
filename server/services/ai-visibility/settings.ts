import { componentLogger } from "#server/infra/logger";
import * as questionRepo from "#server/repositories/ai-visibility-question.repo";
import * as settingsRepo from "#server/repositories/ai-visibility-settings.repo";
import type { AiVisibilitySettingsRow } from "#server/repositories/ai-visibility-settings.repo";
import type { Actor } from "#server/services/context";
import {
  getLocationByCode,
  listLanguages,
} from "#server/services/dataforseo/reference-data";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  confirmRequired,
  hideEstimate,
} from "#server/services/spend/owner-amounts";
import type {
  AiVisibilitySettingsDto,
  AiVisibilitySettingsViewDto,
} from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
  aiVisibilityMonthlyEstimate,
} from "~~/shared/utils/ai-visibility";
import {
  canonicalLanguageCode,
  sameLanguageCode,
} from "~~/shared/utils/language-code";
import {
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
} from "~~/shared/utils/serp-tracking-defaults";

import { AI_ENGINES } from "./engines";
import { enqueueAiVisibilityRun } from "./enqueue";
import { assertAiVisibilityEnabled } from "./gate";

const log = componentLogger("aiVisibility");

export type AiVisibilitySettingsInput = {
  enabled: boolean;
  locationCode: number;
  languageCode: string;
  brandName: string;
  brandVariants: string[];
  confirmCost?: boolean;
};

function toDto(
  row: AiVisibilitySettingsRow | undefined,
): AiVisibilitySettingsDto {
  return {
    enabled: row?.enabled ?? false,
    locationCode: row?.locationCode ?? DEFAULT_SERP_LOCATION_CODE,
    languageCode: row?.languageCode ?? DEFAULT_SERP_LANGUAGE,
    brandName: row?.brandName ?? "",
    brandVariants: row?.brandVariants ?? [],
    costConfirmedAt: row?.costConfirmedAt?.toISOString() ?? null,
  };
}

function estimateFor(activeQuestions: number) {
  return aiVisibilityMonthlyEstimate({
    activeQuestions,
    engines: Object.values(AI_ENGINES),
  });
}

async function view(
  actor: Actor,
  projectId: number,
  row: AiVisibilitySettingsRow | undefined,
): Promise<AiVisibilitySettingsViewDto> {
  const activeQuestions = await questionRepo.countActive(projectId);
  const visible = await amountsVisibleTo(actor);
  return {
    settings: toDto(row),
    engines: Object.keys(AI_ENGINES),
    activeQuestions,
    maxActiveQuestions: AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
    estimate: hideEstimate(estimateFor(activeQuestions), visible),
    maxEstimate: hideEstimate(
      estimateFor(AI_VISIBILITY_MAX_ACTIVE_QUESTIONS),
      visible,
    ),
  };
}

export async function getAiVisibilitySettings(
  actor: Actor,
  projectCuid: string,
): Promise<AiVisibilitySettingsViewDto> {
  await assertAiVisibilityEnabled();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  return view(actor, project.id, await settingsRepo.findByProject(project.id));
}

/** The market must be one the provider lists. Answers for countries only. */
async function resolveMarket(locationCode: number, languageCode: string) {
  const [location, languages] = await Promise.all([
    getLocationByCode(locationCode),
    listLanguages(),
  ]);
  if (!location || location.locationType !== "Country") {
    throw new ServiceError(400, "locationCode is not a known country", {
      code: "invalid_market",
    });
  }
  const requested = canonicalLanguageCode(languageCode);
  const language = languages.find((entry) =>
    sameLanguageCode(entry.languageCode, requested),
  );
  if (!language) {
    throw new ServiceError(400, "languageCode is not a known language", {
      code: "invalid_market",
    });
  }
  return { locationCode, languageCode: language.languageCode };
}

/** Trimmed, without empty entries, duplicates and the name itself. */
function brandSpellings(name: string, variants: string[]): string[] {
  const seen = new Set([name.toLowerCase()]);
  return variants.flatMap((variant) => {
    const value = variant.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) return [];
    seen.add(key);
    return [value];
  });
}

/**
 * Stores the settings. Switching on needs the confirmation of the cost, stored
 * or sent along, and queues this week's run.
 */
export async function saveAiVisibilitySettings(
  actor: Actor,
  projectCuid: string,
  input: AiVisibilitySettingsInput,
): Promise<AiVisibilitySettingsViewDto> {
  await assertAiVisibilityEnabled();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const brandName = input.brandName.trim();
  if (!brandName) {
    throw new ServiceError(400, "A brand name is required", {
      code: "invalid_brand",
    });
  }
  const market = await resolveMarket(input.locationCode, input.languageCode);
  const stored = await settingsRepo.findByProject(project.id);

  const confirm = input.confirmCost === true;
  if (input.enabled && !confirm && !stored?.costConfirmedAt) {
    throw confirmRequired(
      "The weekly cost must be confirmed before this is switched on",
      estimateFor(AI_VISIBILITY_MAX_ACTIVE_QUESTIONS),
      await amountsVisibleTo(actor),
    );
  }

  const row = await settingsRepo.upsert({
    projectId: project.id,
    enabled: input.enabled,
    ...market,
    brandName,
    brandVariants: brandSpellings(brandName, input.brandVariants),
    costConfirmedAt: confirm ? new Date() : (stored?.costConfirmedAt ?? null),
    costConfirmedBy: confirm
      ? typeof actor === "string"
        ? actor
        : actor.reason
      : (stored?.costConfirmedBy ?? null),
  });

  if (row.enabled && !stored?.enabled) {
    // The weekly cron catches up when the queue is not reachable.
    await enqueueAiVisibilityRun(project, "initial").catch((error) =>
      log.warn({ err: error }, "could not queue the first run"),
    );
  }
  return view(actor, project.id, row);
}
