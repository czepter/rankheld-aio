/*
 * Names of a market: the country and the language in the reader's language, a
 * city or region by the data provider's name ("Jena").
 */
import { reactive } from "vue";

import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";
import {
  languageName,
  marketLabel,
  regionName,
} from "~~/shared/utils/market-names";

export function useMarketNames() {
  const { locale } = useI18n();
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const { data } = useAsyncData(
    "dataforseo-countries",
    () =>
      $fetch<{ countries: DataForSeoLocationDto[] }>(
        "/api/dataforseo/locations/countries",
        { headers },
      ),
    { default: () => ({ countries: [] as DataForSeoLocationDto[] }) },
  );

  /* Cities and regions are looked up once each, when first shown. */
  const places = reactive(new Map<number, string | null>());

  const country = (code: number) =>
    data.value?.countries.find((entry) => entry.locationCode === code);

  function place(code: number): string {
    const known = country(code);
    if (known)
      return regionName(known.countryIsoCode, locale.value, known.locationName);
    if (!places.has(code) && !import.meta.server) {
      places.set(code, null);
      void $fetch<{ location: DataForSeoLocationDto | null }>(
        `/api/dataforseo/locations/${code}`,
      ).then(
        ({ location }) => places.set(code, location?.locationName ?? null),
        () => places.delete(code),
      );
    }
    return places.get(code)?.split(",")[0] ?? "";
  }

  const language = (code: string) => languageName(code, locale.value);

  /** "Jena · Deutsch" */
  const market = (locationCode: number, languageCode: string) =>
    marketLabel(place(locationCode), language(languageCode));

  const isCountry = (code: number) => !!country(code);

  return { place, language, market, isCountry };
}
