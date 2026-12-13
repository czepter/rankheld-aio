import { requireAdmin } from "~~/server/utils/require-admin";
import {
  getProviderCosts,
  isProviderCostPeriod,
} from "#server/services/admin/provider-costs";

/**
 * What the provider cost, per project and feature (ADR-010).
 * `?period=today|month|90d`, default `month`. Admin only.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const requested = getQuery(event).period;
  const period = requested === undefined ? "month" : requested;
  if (!isProviderCostPeriod(period)) {
    throw createError({
      statusCode: 400,
      statusMessage: "period must be today, month or 90d",
    });
  }
  return getProviderCosts(period);
});
