// DTOs for the cached DataForSEO location/language reference lists
// (server/db/schema.postgres.ts: dataforseoLocations/dataforseoLanguages).
export type DataForSeoLocationDto = {
  locationCode: number;
  locationName: string;
  countryIsoCode: string;
  locationType: string;
  defaultLanguageCode: string;
};

export type DataForSeoLanguageDto = {
  languageCode: string;
  languageName: string;
};
