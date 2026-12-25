import { isInvitationRequired } from "#server/services/auth/registration";

/** Public: whether the sign-up form needs an invitation. Nothing else. */
export default defineEventHandler(async () => ({
  inviteRequired: await isInvitationRequired(),
}));
