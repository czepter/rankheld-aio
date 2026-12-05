import {
  failSilentRuns,
  runDueAuditSchedules,
} from "#server/services/audit/schedule";
import { isBrowserlessConfigured } from "../lib/browserless";

export async function processSiteAuditTick() {
  const now = new Date();
  const ended = await failSilentRuns(now);
  const due = await runDueAuditSchedules({
    now,
    renderAvailable: isBrowserlessConfigured(),
  });
  return { ended, ...due };
}
