// The registration rules as Better Auth hooks (ADR-014). Kept apart from
// auth.ts so a test can put the same functions on an in-memory instance.

import { APIError, createAuthMiddleware } from "better-auth/api";

import { normalizeEmailLocale } from "#server/emails/i18n";
import {
  admitRegistration,
  completeRegistration,
  isInvitationRequired,
  RegistrationRefusedError,
  releaseAdmission,
  type RegistrationAdmission,
} from "#server/services/auth/registration";
import { componentLogger } from "#server/infra/logger";
import {
  INVITATION_REQUIRED,
  REGISTRATION_FAILED,
} from "~~/shared/utils/registration";

const log = componentLogger("registration");

const SIGN_UP = "/sign-up/email";

/**
 * One answer for every refusal, so it says nothing about the token or the
 * address. Not 403: Better Auth turns a 403 from user creation into a fake
 * success.
 */
const refusal = () =>
  new APIError("UNPROCESSABLE_ENTITY", {
    code: INVITATION_REQUIRED,
    message: "An invitation is required to create an account.",
  });

const admissionOf = (context: unknown): RegistrationAdmission | undefined =>
  (context as { registrationAdmission?: RegistrationAdmission } | null)
    ?.registrationAdmission;

export async function handleBeforeSignUp(ctx: {
  path: string;
  body?: unknown;
}): Promise<
  { context: { registrationAdmission: RegistrationAdmission } } | undefined
> {
  if (ctx.path !== SIGN_UP) return;
  const admission = await admitRegistration(
    (ctx.body as { invitationToken?: unknown } | undefined)?.invitationToken,
  );
  if (!admission) throw refusal();
  return { context: { registrationAdmission: admission } };
}

export const beforeSignUp = createAuthMiddleware(handleBeforeSignUp);

/** A claim that did not lead to an account is given back at once. */
export async function handleAfterSignUp(ctx: { path: string }): Promise<void> {
  if (ctx.path !== SIGN_UP) return;
  const admission = admissionOf(ctx);
  if (!admission) return;
  try {
    await releaseAdmission(admission);
  } catch (err) {
    /* The lease runs out by itself; the answer stays as it is. */
    log.error({ err }, "failed to release an invitation claim");
  }
}

export const afterSignUp = createAuthMiddleware(handleAfterSignUp);

/** The door for every way Better Auth may create a user. */
export async function beforeUserCreate(
  user: Record<string, unknown>,
  context: unknown,
): Promise<{ data: Record<string, unknown> } | undefined> {
  if (!admissionOf(context) && (await isInvitationRequired())) {
    throw refusal();
  }
  if (user && typeof user === "object" && "locale" in user) {
    return {
      data: {
        ...user,
        locale:
          user.locale === undefined
            ? undefined
            : normalizeEmailLocale(user.locale),
      },
    };
  }
  return undefined;
}

/** Normalizes user-editable locale values on profile updates. */
export async function beforeUserUpdate(
  user: Record<string, unknown>,
): Promise<{ data: Record<string, unknown> } | undefined> {
  if (
    user &&
    typeof user === "object" &&
    "locale" in user &&
    user.locale !== undefined
  ) {
    return {
      data: {
        ...user,
        locale: normalizeEmailLocale(user.locale),
      },
    };
  }
  return undefined;
}

/** Runs in the sign-up transaction: a throw here removes the user again. */
export async function beforeAccountCreate(
  account: { userId: string },
  context: unknown,
): Promise<void> {
  const admission = admissionOf(context);
  if (!admission) return;
  try {
    await completeRegistration(admission, account.userId);
  } catch (err) {
    if (err instanceof RegistrationRefusedError) throw refusal();
    /* The name only: a driver error carries the query and its values. */
    log.error(
      { errorName: (err as Error | null)?.name },
      "failed to complete a registration",
    );
    /* An APIError, so the after hook still releases the claim. */
    throw new APIError("INTERNAL_SERVER_ERROR", {
      code: REGISTRATION_FAILED,
      message: "Registration failed.",
    });
  }
}
