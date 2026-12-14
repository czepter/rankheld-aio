/**
 * The market a research page searches in: the project's SERP default until the
 * user picks another, with its German names for the button.
 */
import { computed, ref } from "vue";

import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

const FALLBACK = { locationCode: 2276, languageCode: "de" };

export function useResearchMarket(
  projectId: string,
  initial: { locationCode?: number; languageCode?: string } = {},
) {
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const { data: defaults } = useAsyncData(`serp-defaults:${projectId}`, () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/serp-defaults`, {
      headers,
    }),
  );
  const { data: countries } = useAsyncData("dataforseo-countries", () =>
    $fetch<{ countries: DataForSeoLocationDto[] }>(
      "/api/dataforseo/locations/countries",
      { headers },
    ),
  );
  const chosenLocation = ref<number | null>(initial.locationCode ?? null);
  const chosenLanguage = ref<string | null>(initial.languageCode ?? null);

  const locationCode = computed({
    get: () =>
      chosenLocation.value ??
      defaults.value?.defaultSerpLocationCode ??
      FALLBACK.locationCode,
    set: (value: number | null) => {
      chosenLocation.value = value;
    },
  });
  const languageCode = computed({
    get: () =>
      chosenLanguage.value ??
      defaults.value?.defaultSerpLanguageCode ??
      FALLBACK.languageCode,
    set: (value: string | null) => {
      chosenLanguage.value = value;
    },
  });

  /* The provider names countries and languages in English; a reader gets
     their own words. A region or city is not in the country list, so its
     name is looked up once. */
  const { locale } = useI18n();
  const known = ref(new Map<number, string>());
  const asked = new Set<number>();
  async function lookUp(code: number) {
    if (asked.has(code)) return;
    asked.add(code);
    const { location } = await $fetch<{
      location: DataForSeoLocationDto | null;
    }>(`/api/dataforseo/locations/${code}`);
    if (!location) return;
    // "Jena,Thuringia,Germany": the button only has room for the place.
    const [place] = location.locationName.split(",");
    known.value = new Map(known.value).set(code, place!);
  }

  function displayName(type: "region" | "language", code: string) {
    try {
      return new Intl.DisplayNames([locale.value], { type }).of(code) ?? code;
    } catch {
      return code;
    }
  }

  function countryName(code: number) {
    const country = countries.value?.countries.find(
      (c) => c.locationCode === code,
    );
    if (country) return displayName("region", country.countryIsoCode);
    const name = known.value.get(code);
    if (name) return name;
    // Until the countries are here, every code would look like a city.
    if (!import.meta.server && countries.value) {
      // On failure the code stays on screen.
      lookUp(code).catch(() => {});
    }
    return String(code);
  }

  const locationName = computed(() => countryName(locationCode.value));
  const label = computed(
    () =>
      `${locationName.value} · ${displayName("language", languageCode.value)}`,
  );

  function set(location: number, language: string) {
    chosenLocation.value = location;
    chosenLanguage.value = language;
  }

  return {
    locationCode,
    languageCode,
    locationName,
    countryName,
    label,
    set,
  };
}
