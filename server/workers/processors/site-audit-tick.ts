import { sweepStaleLighthouse } from "#server/services/audit/lighthouse";
import {
  failSilentRuns,
  runDueAuditSchedules,
} from "#server/services/audit/schedule";
import { isBrowserlessConfigured } from "../lib/browserless";

export async function processSiteAuditTick() {
  const now = new Date();
  const ended = await failSilentRuns(now);
  const lighthouseFailed = await sweepStaleLighthouse(now);
  const due = await runDueAuditSchedules({
    now,
    renderAvailable: isBrowserlessConfigured(),
  });
  return { ended, lighthouseFailed, ...due };
}
