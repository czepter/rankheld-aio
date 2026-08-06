// Country-ISO-code → primary language-code map used to derive
// dataforseo_locations.default_language_code at sync time. DataForSEO's
// /v3/serp/google/locations rows do not reliably carry per-location language
// data, so this static map is the source of truth rather than a true
// "fallback" — COUNTRY_LANGUAGE_OVERRIDE below only exists for the handful of
// countries where the base map's choice needs correcting (e.g. multiple
// official languages). Extend both as gaps surface.
const COUNTRY_LANGUAGE_BASE: Record<string, string> = {
  US: "en",
  GB: "en",
  AU: "en",
  NZ: "en",
  IE: "en",
  ZA: "en",
  IN: "en",
  DE: "de",
  AT: "de",
  FR: "fr",
  ES: "es",
  MX: "es",
  AR: "es",
  CO: "es",
  CL: "es",
  PE: "es",
  IT: "it",
  PT: "pt",
  BR: "pt",
  NL: "nl",
  SE: "sv",
  NO: "no",
  DK: "da",
  FI: "fi",
  PL: "pl",
  CZ: "cs",
  SK: "sk",
  HU: "hu",
  RO: "ro",
  BG: "bg",
  GR: "el",
  TR: "tr",
  RU: "ru",
  UA: "uk",
  JP: "ja",
  KR: "ko",
  CN: "zh",
  HK: "zh",
  TW: "zh",
  SG: "en",
  TH: "th",
  VN: "vi",
  ID: "id",
  MY: "ms",
  PH: "en",
  SA: "ar",
  AE: "ar",
  EG: "ar",
  IL: "he",
  HR: "hr",
  SI: "sl",
  EE: "et",
  LV: "lv",
  LT: "lt",
};

const COUNTRY_LANGUAGE_OVERRIDE: Record<string, string> = {
  CH: "de", // Switzerland: de/fr/it/rm — German is DataForSEO's most-queried default
  BE: "nl", // Belgium: nl/fr/de
  CA: "en", // Canada: en/fr
  LU: "fr", // Luxembourg: fr/de/lb
};

const DEFAULT_FALLBACK_LANGUAGE = "en";

/** Derive a location's default language purely from its country ISO code. */
export function deriveDefaultLanguageCode(countryIsoCode: string): string {
  const iso = countryIsoCode.toUpperCase();
  return (
    COUNTRY_LANGUAGE_OVERRIDE[iso] ??
    COUNTRY_LANGUAGE_BASE[iso] ??
    DEFAULT_FALLBACK_LANGUAGE
  );
}
