import { getAccountTrackingSettings } from "#server/services/account/tracking-settings";
import {
  isSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { DEFAULT_SERP_FETCH_FREQUENCY } from "~~/shared/utils/serp-tracking-defaults";
import { isSerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import { resolveUnitInput, type SerpKeywordUnitInput } from "./constants";

export type RequestedTracking = {
  locationCode?: number;
  languageCode?: string;
  device?: string;
  fetchFrequency?: string;
};

export type TrackingOwner = {
  userId: string;
  defaultSerpLocationCode: number | null;
  defaultSerpLanguageCode: string | null;
};

export type ResolvedTracking = {
  unit: SerpKeywordUnitInput;
  fetchFrequency: SerpFetchFrequency;
};

/**
 * What a new tracked keyword gets when the request leaves things out.
 *
 *   location, language: request, project default, account default, system
 *   device, cadence:    request, account default, system (projects have none)
 *
 * The single place for this chain: `createTrackedKeywords` and the add
 * estimate both call it, so the estimate prices exactly what the write does.
 * An invalid request value counts as omitted, as it did before.
 */
export async function resolveTrackingInput(
  owner: TrackingOwner,
  requested?: RequestedTracking,
): Promise<ResolvedTracking> {
  const { defaults } = await getAccountTrackingSettings(owner.userId);

  const unit = resolveUnitInput({
    locationCode:
      (typeof requested?.locationCode === "number"
        ? requested.locationCode
        : undefined) ??
      owner.defaultSerpLocationCode ??
      defaults.locationCode ??
      undefined,
    languageCode:
      (typeof requested?.languageCode === "string"
        ? requested.languageCode
        : "") ||
      owner.defaultSerpLanguageCode ||
      defaults.languageCode ||
      undefined,
    device: isSerpKeywordDevice(requested?.device)
      ? requested.device
      : (defaults.device ?? undefined),
  });

  const fetchFrequency: SerpFetchFrequency = isSerpFetchFrequency(
    requested?.fetchFrequency,
  )
    ? requested.fetchFrequency
    : (defaults.fetchFrequency ?? DEFAULT_SERP_FETCH_FREQUENCY);

  return { unit, fetchFrequency };
}
