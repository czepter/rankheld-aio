import { advanceDueChains } from "#server/services/serp/measure-chain-tick";

type SerpMeasureChainJob = {
  data?: { triggeredBy?: string };
};

/** Adapter: all chain logic lives in the service. */
export async function processSerpMeasureChain(_job: SerpMeasureChainJob) {
  return advanceDueChains();
}
