/*
 * Names of a market: the country and the language in the reader's language, a
 * city or region by the data provider's name ("Jena").
 */
import { reactive } from "vue";

import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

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

  const regionName = (iso: string, fallback: string) => {
    try {
      return (
        new Intl.DisplayNames([locale.value], { type: "region" }).of(iso) ??
        fallback
      );
    } catch {
      return fallback;
    }
  };

  function place(code: number): string {
    const known = country(code);
    if (known) return regionName(known.countryIsoCode, known.locationName);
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

  function language(code: string): string {
    try {
      return (
        new Intl.DisplayNames([locale.value], { type: "language" }).of(code) ??
        code
      );
    } catch {
      return code;
    }
  }

  /** "Jena · Deutsch" */
  const market = (locationCode: number, languageCode: string) =>
    [place(locationCode), language(languageCode)].filter(Boolean).join(" · ");

  const isCountry = (code: number) => !!country(code);

  return { place, language, market, isCountry };
}
