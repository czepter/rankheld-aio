import { isTeamsEnabled } from "#server/services/teams/gate";

/**
 * Whether a mail about a project may go out (RANKH-81, stage 3). Every such
 * mail goes to the project's owner, who can switch them off per project
 * (`projects.mails_enabled`). Each sender asks here, after it has loaded the
 * project's context and before it reserves a dedupe key or sends, so a muted
 * project leaves no trace that would hold back the mail after it is switched
 * on again. `mail-switch-coverage.test.ts` fails when a sender does not ask.
 *
 * While teams are off nobody can reach the switch. A project that was muted
 * before then mails again, so it cannot stay silent with no way to undo it.
 */
export async function projectMailsAllowed(project: {
  mailsEnabled: boolean;
}): Promise<boolean> {
  if (project.mailsEnabled) return true;
  return !(await isTeamsEnabled());
}
