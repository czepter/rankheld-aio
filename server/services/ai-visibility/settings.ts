import { componentLogger } from "#server/infra/logger";
import * as questionRepo from "#server/repositories/ai-visibility-question.repo";
import * as runRepo from "#server/repositories/ai-visibility-run.repo";
import * as settingsRepo from "#server/repositories/ai-visibility-settings.repo";
import type { AiVisibilitySettingsRow } from "#server/repositories/ai-visibility-settings.repo";
import type { Actor } from "#server/services/context";
import {
  getLocationByCode,
  listLanguages,
} from "#server/services/dataforseo/reference-data";
import { ServiceError } from "#server/services/errors";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import { isSystemContext } from "#server/services/context";
import { checkSpend } from "#server/services/spend/check";
import {
  isSpendLimitReachedError,
  type SpendScope,
} from "#server/services/spend/errors";
import { hideEstimate } from "#server/services/spend/owner-amounts";
import { getProjectSpend } from "#server/services/spend/project-spend";
import type {
  AiVisibilityCostConsent,
  AiVisibilityCostPreviewDto,
  AiVisibilitySettingsDto,
  AiVisibilitySettingsViewDto,
} from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
  aiVisibilityRunEstimate,
  isoWeekStart,
} from "~~/shared/utils/ai-visibility";
import {
  canonicalLanguageCode,
  sameLanguageCode,
} from "~~/shared/utils/language-code";
import {
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
} from "~~/shared/utils/serp-tracking-defaults";

import { AI_VISIBILITY_OWN_COST_VISIBLE, requireCostConsent } from "./consent";
import type { AiEngine } from "./engines";
import { projectAiEngines } from "./engines/enabled";
import { enqueueAiVisibilityRun } from "./enqueue";
import { estimateFor, spendContextOf } from "./estimate";
import { requireAiVisibilityProject } from "./gate";

const log = componentLogger("aiVisibility");

export type AiVisibilitySettingsInput = AiVisibilityCostConsent & {
  enabled: boolean;
  locationCode: number;
  languageCode: string;
  brandName: string;
  brandVariants: string[];
  /** The AI searches the consent was to; required when switching on. */
  engines?: string[];
};

export type AiVisibilityEngineConfirmation = AiVisibilityCostConsent & {
  engines: string[];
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
    confirmedEngines: row?.costConfirmedEngines ?? [],
  };
}

const keysOf = (engines: readonly AiEngine[]) =>
  engines.map((engine) => engine.key);

/**
 * The consent must name the AI searches the shown amount included: the instance
 * may have switched one on between the preview and the click.
 */
function assertSameEngines(
  seen: readonly string[],
  enabled: readonly AiEngine[],
): void {
  const sorted = (keys: readonly string[]) => [...new Set(keys)].sort().join();
  if (sorted(seen) !== sorted(keysOf(enabled))) {
    throw new ServiceError(409, "The selection of AI searches has changed", {
      code: "engines_changed",
    });
  }
}

async function view(
  actor: Actor,
  projectId: number,
  row: AiVisibilitySettingsRow | undefined,
): Promise<AiVisibilitySettingsViewDto> {
  const [activeQuestions, switchOnRunsNow] = await Promise.all([
    questionRepo.countActive(projectId),
    // The rule of the run's claim, asked of this week's row.
    runRepo.wouldStartRun(projectId, isoWeekStart(new Date())),
  ]);
  const visible = AI_VISIBILITY_OWN_COST_VISIBLE;
  const { enabled, active, pending } = await projectAiEngines(row);
  // What would be paid: switching on confirms every switched-on AI search.
  const paid = row?.enabled ? active : enabled;
  return {
    settings: toDto(row),
    engines: keysOf(enabled),
    activeEngines: keysOf(active),
    pendingEngines: keysOf(pending),
    activeQuestions,
    maxActiveQuestions: AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
    estimate: hideEstimate(estimateFor(activeQuestions, paid), visible),
    maxEstimate: hideEstimate(
      estimateFor(AI_VISIBILITY_MAX_ACTIVE_QUESTIONS, paid),
      visible,
    ),
    switchOnRunsNow,
  };
}

export async function getAiVisibilitySettings(
  actor: Actor,
  projectCuid: string,
): Promise<AiVisibilitySettingsViewDto> {
  const project = await requireAiVisibilityProject(
    actor,
    projectCuid,
    "project.read",
  );
  return view(actor, project.id, await settingsRepo.findByProject(project.id));
}

type PreviewProject = { id: number; cuid: string; userId: string };

/**
 * The limit that would refuse the monthly worst case now, as one request; null
 * when it fits every limit. Only a look: a refusal here mails nobody.
 */
async function blockingLimit(
  actor: Actor,
  project: PreviewProject,
  maxUsd: number,
): Promise<SpendScope | null> {
  try {
    await checkSpend(
      spendContextOf(actor, project),
      { maxUsd },
      { class: "scheduled", notify: false },
    );
    return null;
  } catch (error) {
    if (isSpendLimitReachedError(error)) return error.scope;
    throw error;
  }
}

/** `confirm`: every switched-on AI search, as a confirmation would pay them. */
export type AiVisibilityPreviewScope = "confirm";

async function costPreview(
  actor: Actor,
  project: PreviewProject,
  activeQuestions: number,
  scope?: AiVisibilityPreviewScope,
): Promise<AiVisibilityCostPreviewDto> {
  const visible = await amountsVisibleTo(actor);
  const settings = await settingsRepo.findByProject(project.id);
  const { enabled, active } = await projectAiEngines(settings);
  const engines = scope !== "confirm" && settings?.enabled ? active : enabled;
  const perMonth = estimateFor(activeQuestions, engines);
  // What the project's owner may see of its month; hidden amounts stay null.
  const spend =
    visible && !isSystemContext(actor)
      ? await getProjectSpend(actor, project.cuid)
      : null;
  const blocked = await blockingLimit(actor, project, perMonth.maxUsd);
  // A member never learns that it is the owner's account cap.
  const foreignCap =
    blocked === "account_month" &&
    !isSystemContext(actor) &&
    actor !== project.userId;
  return {
    activeQuestions,
    engines: keysOf(engines),
    perRun: hideEstimate(
      // This feature's own cost is always shown; the project's limit is not.
      aiVisibilityRunEstimate({ activeQuestions, engines }),
      AI_VISIBILITY_OWN_COST_VISIBLE,
    ),
    perMonth: hideEstimate(perMonth, AI_VISIBILITY_OWN_COST_VISIBLE),
    projectMonth: {
      limited: spend ? spend.freeLimit !== null : null,
      freeUsd: spend?.monthFreeUsd ?? null,
      freeLimit: spend?.freeLimit ?? null,
      fits: blocked === null,
      blockedBy: foreignCap ? null : blocked,
    },
  };
}

/** The cost of the weekly checks with a planned number of active questions. */
export async function getAiVisibilityCostPreview(
  actor: Actor,
  projectCuid: string,
  activeQuestions: number,
  scope?: AiVisibilityPreviewScope,
): Promise<AiVisibilityCostPreviewDto> {
  const project = await requireAiVisibilityProject(
    actor,
    projectCuid,
    "project.read",
  );
  return costPreview(actor, project, activeQuestions, scope);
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
 * The consent to the monthly worst case of the project's active questions in
 * `engines`, which must also fit the spend limits.
 */
async function requireMonthConsent(
  actor: Actor,
  project: PreviewProject,
  input: AiVisibilityCostConsent,
  engines: readonly AiEngine[],
  message: string,
): Promise<void> {
  const estimate = estimateFor(
    await questionRepo.countActive(project.id),
    engines,
  );
  const ceiling = await requireCostConsent(input, estimate, message);
  // No `hidingAmounts`: a `cost_above_max` names this feature's own cost,
  // which is always shown. A limit refusal comes worded by the spend guard.
  await checkSpend(spendContextOf(actor, project), estimate, {
    maxCostUsd: ceiling,
    class: "scheduled",
  });
}

/** Who confirmed: the user, or why the system acted. */
const confirmedBy = (actor: Actor) =>
  isSystemContext(actor) ? actor.reason : actor;

/**
 * Stores the settings. Switching on needs the confirmation of the cost, stored
 * or sent along, and queues this week's run.
 */
export async function saveAiVisibilitySettings(
  actor: Actor,
  projectCuid: string,
  input: AiVisibilitySettingsInput,
): Promise<AiVisibilitySettingsViewDto> {
  const project = await requireAiVisibilityProject(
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

  // Switching on needs the consent to what the user was shown: the monthly
  // worst case of the active questions in the named AI searches.
  const switchingOn = input.enabled && !stored?.enabled;
  let confirmedEngines: string[] | undefined;
  if (switchingOn) {
    const { enabled } = await projectAiEngines(stored);
    if (!input.engines) {
      throw new ServiceError(400, "The confirmed AI searches are required", {
        code: "engines_required",
      });
    }
    assertSameEngines(input.engines, enabled);
    await requireMonthConsent(
      actor,
      project,
      input,
      enabled,
      "The monthly cost must be confirmed before this is switched on",
    );
    confirmedEngines = keysOf(enabled);
  }

  const row = await settingsRepo.upsert({
    projectId: project.id,
    enabled: input.enabled,
    ...market,
    brandName,
    brandVariants: brandSpellings(brandName, input.brandVariants),
    costConfirmedAt: switchingOn
      ? new Date()
      : (stored?.costConfirmedAt ?? null),
    costConfirmedBy: switchingOn
      ? confirmedBy(actor)
      : (stored?.costConfirmedBy ?? null),
    // Left out otherwise, so the stored list stays.
    ...(confirmedEngines ? { costConfirmedEngines: confirmedEngines } : {}),
  });

  if (row.enabled && !stored?.enabled) {
    // The weekly cron catches up when the queue is not reachable.
    await enqueueAiVisibilityRun(project, "initial").catch((error) =>
      log.warn({ err: error }, "could not queue the first run"),
    );
  }
  return view(actor, project.id, row);
}

/**
 * A switched-on project confirms the AI searches switched on since: the consent
 * is to the month of all of them, and replaces the stored list. No run is
 * queued, this week's may already be claimed: the next weekly run asks them.
 */
export async function confirmAiVisibilityEngines(
  actor: Actor,
  projectCuid: string,
  input: AiVisibilityEngineConfirmation,
): Promise<AiVisibilitySettingsViewDto> {
  const project = await requireAiVisibilityProject(
    actor,
    projectCuid,
    "project.spend",
  );
  const stored = await settingsRepo.findByProject(project.id);
  if (!stored?.enabled) {
    throw new ServiceError(409, "AI visibility is not switched on", {
      code: "not_enabled",
    });
  }
  const { enabled } = await projectAiEngines(stored);
  assertSameEngines(input.engines, enabled);
  await requireMonthConsent(
    actor,
    project,
    input,
    enabled,
    "The monthly cost of the AI searches must be confirmed",
  );
  const row = await settingsRepo.confirmCost(project.id, {
    costConfirmedAt: new Date(),
    costConfirmedBy: confirmedBy(actor),
    costConfirmedEngines: keysOf(enabled),
  });
  return view(actor, project.id, row);
}
