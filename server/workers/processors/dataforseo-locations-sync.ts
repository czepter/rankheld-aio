import { syncDataForSeoLocationsAndLanguages } from "#server/utils/dataforseo-locations-sync";

interface DataForSeoLocationsSyncJob {
  data: {
    triggeredBy?: string;
  };
}

export async function processDataForSeoLocationsSync(
  _job: DataForSeoLocationsSyncJob,
) {
  return syncDataForSeoLocationsAndLanguages();
}
