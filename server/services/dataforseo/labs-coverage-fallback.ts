/**
 * The markets the data provider's research (Labs) data covers, with the
 * languages it has for each, in the provider's spelling. Copied from the
 * provider's published list (locations_and_languages_dataforseo_labs, file of
 * 2026-11-02, rows for Google). Two readers:
 *
 * - migration 0081 fills `dataforseo_locations.labs_language_codes` of existing
 *   rows from it, so no market reads as unknown until the next monthly sync;
 * - the locations sync falls back to it when the provider's own list cannot be
 *   read, so the first sync of a fresh install fills the column as well.
 *
 * The live list wins whenever the sync can read it.
 */
export const LABS_COVERAGE_FALLBACK: readonly {
  locationCode: number;
  languageCodes: readonly string[];
}[] = (
  [
  [2008, ["sq"]], // Albania
  [2012, ["fr", "ar"]], // Algeria
  [2024, ["pt"]], // Angola
  [2031, ["az"]], // Azerbaijan
  [2032, ["es"]], // Argentina
  [2036, ["en"]], // Australia
  [2040, ["de"]], // Austria
  [2048, ["ar"]], // Bahrain
  [2050, ["bn"]], // Bangladesh
  [2051, ["hy"]], // Armenia
  [2056, ["fr", "nl", "de"]], // Belgium
  [2068, ["es"]], // Bolivia
  [2070, ["bs"]], // Bosnia and Herzegovina
  [2076, ["pt"]], // Brazil
  [2100, ["bg"]], // Bulgaria
  [2104, ["en"]], // Myanmar (Burma)
  [2116, ["en"]], // Cambodia
  [2120, ["fr"]], // Cameroon
  [2124, ["en", "fr"]], // Canada
  [2144, ["en"]], // Sri Lanka
  [2152, ["es"]], // Chile
  [2158, ["zh-TW"]], // Taiwan
  [2170, ["es"]], // Colombia
  [2188, ["es"]], // Costa Rica
  [2191, ["hr"]], // Croatia
  [2196, ["el", "en"]], // Cyprus
  [2203, ["cs"]], // Czechia
  [2208, ["da"]], // Denmark
  [2218, ["es"]], // Ecuador
  [2222, ["es"]], // El Salvador
  [2233, ["et"]], // Estonia
  [2246, ["fi"]], // Finland
  [2250, ["fr"]], // France
  [2276, ["de"]], // Germany
  [2288, ["en"]], // Ghana
  [2300, ["el", "en"]], // Greece
  [2320, ["es"]], // Guatemala
  [2344, ["en", "zh-TW"]], // Hong Kong
  [2348, ["hu"]], // Hungary
  [2356, ["en", "hi"]], // India
  [2360, ["en", "id"]], // Indonesia
  [2372, ["en"]], // Ireland
  [2376, ["he", "ar"]], // Israel
  [2380, ["it"]], // Italy
  [2384, ["fr"]], // Cote d'Ivoire
  [2392, ["ja"]], // Japan
  [2398, ["ru"]], // Kazakhstan
  [2400, ["ar"]], // Jordan
  [2404, ["en"]], // Kenya
  [2410, ["ko"]], // South Korea
  [2428, ["lv"]], // Latvia
  [2440, ["lt"]], // Lithuania
  [2458, ["en", "ms"]], // Malaysia
  [2470, ["en"]], // Malta
  [2484, ["es"]], // Mexico
  [2492, ["fr"]], // Monaco
  [2498, ["ro"]], // Moldova
  [2504, ["ar", "fr"]], // Morocco
  [2528, ["nl"]], // Netherlands
  [2554, ["en"]], // New Zealand
  [2558, ["es"]], // Nicaragua
  [2566, ["en"]], // Nigeria
  [2578, ["nb"]], // Norway
  [2586, ["en", "ur"]], // Pakistan
  [2591, ["es"]], // Panama
  [2600, ["es"]], // Paraguay
  [2604, ["es"]], // Peru
  [2608, ["en", "tl"]], // Philippines
  [2616, ["pl"]], // Poland
  [2620, ["pt"]], // Portugal
  [2642, ["ro"]], // Romania
  [2682, ["ar", "en"]], // Saudi Arabia
  [2686, ["fr"]], // Senegal
  [2688, ["sr"]], // Serbia
  [2702, ["en", "zh-CN"]], // Singapore
  [2703, ["sk"]], // Slovakia
  [2704, ["en", "vi"]], // Vietnam
  [2705, ["sl"]], // Slovenia
  [2710, ["en"]], // South Africa
  [2724, ["es"]], // Spain
  [2752, ["sv"]], // Sweden
  [2756, ["de", "fr", "it"]], // Switzerland
  [2764, ["th"]], // Thailand
  [2784, ["ar", "en"]], // United Arab Emirates
  [2788, ["ar"]], // Tunisia
  [2792, ["tr"]], // Turkiye
  [2804, ["uk", "ru"]], // Ukraine
  [2807, ["mk"]], // North Macedonia
  [2818, ["ar", "en"]], // Egypt
  [2826, ["en"]], // United Kingdom
  [2840, ["en", "es"]], // United States
  [2854, ["fr"]], // Burkina Faso
  [2858, ["es"]], // Uruguay
  [2862, ["es"]], // Venezuela
  ] as const
).map(([locationCode, languageCodes]) => ({ locationCode, languageCodes }));
