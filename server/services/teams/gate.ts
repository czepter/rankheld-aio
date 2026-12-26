import { ServiceError } from "#server/services/errors";
import { getInstanceSetting } from "#server/services/settings/instance-settings";

/**
 * The switch of project members and invitations (RANKH-81, stage 2a). While
 * `teams.enabled` is off nothing of it exists: every route and tool answers
 * 404, exactly like a route that was never built. Except taking access away:
 * memberships made while the switch was on keep their access when it goes
 * off, so removing a member and leaving work either way.
 */

export async function isTeamsEnabled(): Promise<boolean> {
  return getInstanceSetting("teams.enabled");
}

/** 404 while the instance has not switched teams on. */
export async function assertTeamsEnabled(): Promise<void> {
  if (!(await isTeamsEnabled())) throw new ServiceError(404, "Not found");
}
