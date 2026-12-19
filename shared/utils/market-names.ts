/* Names of a market, one place for the page and for the text made on the
   server: a country and a language in the reader's language, a city or region
   by the data provider's name ("Jena"). */
import type { DataForSeoLocationDto } from "../types/dataforseo";

/** A country by its ISO code in the reader's language. */
export function regionName(
  iso: string,
  locale: string,
  fallback: string,
): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "region" }).of(iso) ?? fallback
    );
  } catch {
    return fallback;
  }
}

/** A language by its code in the reader's language. */
export function languageName(code: string, locale: string): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code
    );
  } catch {
    return code;
  }
}

/** The place of a location: a country by region name, anything else by the
    first part of the provider's name; empty when the location is unknown. */
export function placeName(
  location: DataForSeoLocationDto | null,
  locale: string,
): string {
  if (!location) return "";
  if (location.locationType === "Country") {
    return regionName(location.countryIsoCode, locale, location.locationName);
  }
  return location.locationName.split(",")[0] ?? "";
}

/** "Jena · Deutsch" */
export function marketLabel(place: string, language: string): string {
  return [place, language].filter(Boolean).join(" · ");
}
