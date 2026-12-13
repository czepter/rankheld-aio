import { z } from "zod";

import { DOMAIN_WATCH_INTERVALS } from "~~/shared/utils/domain-metrics";

const agreement = {
  maxCostUsd: z.number().nonnegative().optional(),
  confirmed: z.boolean().optional(),
};

export const domainCompareBodySchema = z.object(agreement).strict();

export const domainWatchEstimateBodySchema = z
  .object({ interval: z.enum(DOMAIN_WATCH_INTERVALS) })
  .strict();

export const domainWatchBodySchema = z
  .object({ interval: z.enum(DOMAIN_WATCH_INTERVALS), ...agreement })
  .strict();
