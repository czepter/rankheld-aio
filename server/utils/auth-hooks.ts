import { APIError, createAuthMiddleware } from "better-auth/api";

import { componentLogger } from "#server/infra/logger";
import { revokeUserMcpCredentials } from "#server/services/auth/credentials";

import { handleAfterSignUp, handleBeforeSignUp } from "./auth-registration";
import {
  clearSignInAccountRateLimitByKey,
  releaseSignInAccountAttempt,
  reserveSignInAccountAttempt,
} from "./sign-in-rate-limit";

const log = componentLogger("authHooks");

const SIGN_IN_EMAIL = "/sign-in/email";
const CHANGE_PASSWORD = "/change-password";
const RESET_PASSWORD = "/reset-password";

const signInBucketOf = (context: unknown): string | undefined =>
  (context as { signInRateLimitBucket?: string } | null)?.signInRateLimitBucket;

function isApiErrorLike(
  value: unknown,
): value is { statusCode?: number; body?: { code?: string } } {
  return (
    value instanceof Error &&
    "statusCode" in value &&
    typeof (value as { statusCode?: unknown }).statusCode === "number"
  );
}

/** Throws on failure: a revocation that did not complete must not pass. */
async function revokeUserCredentialsForPasswordUpdate(
  userId: string,
): Promise<void> {
  try {
    await revokeUserMcpCredentials(userId);
  } catch (error) {
    log.error(
      {
        errorName: error instanceof Error ? error.name : typeof error,
      },
      "failed to revoke MCP credentials after password update",
    );
    throw new APIError("INTERNAL_SERVER_ERROR", {
      code: "CREDENTIAL_REVOCATION_FAILED",
      message: "Failed to revoke existing credentials.",
    });
  }
}

/**
 * Runs before Better Auth stores a new password, for both `/change-password`
 * (after the current password has been verified) and `/reset-password`. A
 * failed revocation throws here, so the new password is not stored either.
 */
export async function revokeBeforePasswordWrite(
  accountData: Record<string, unknown>,
  context: unknown,
): Promise<void> {
  const endpointCtx = context as {
    path?: string;
    context?: { session?: { user?: { id?: string } } };
    passwordResetUserId?: string;
  } | null;

  const path = endpointCtx?.path;
  if (
    (path !== CHANGE_PASSWORD && path !== RESET_PASSWORD) ||
    typeof accountData?.password !== "string"
  ) {
    return;
  }

  const userId =
    path === CHANGE_PASSWORD
      ? endpointCtx?.context?.session?.user?.id
      : endpointCtx?.passwordResetUserId;
  if (!userId) {
    throw new APIError("INTERNAL_SERVER_ERROR", {
      code: "CREDENTIAL_REVOCATION_FAILED",
      message: "Failed to revoke existing credentials.",
    });
  }

  await revokeUserCredentialsForPasswordUpdate(userId);
}

export const beforeAuthRequest = createAuthMiddleware(async (ctx) => {
  if (ctx.path === SIGN_IN_EMAIL) {
    const email = (ctx.body as { email?: unknown } | undefined)?.email;
    const reservation = await reserveSignInAccountAttempt(email);
    if (!reservation.allowed) {
      throw new APIError(
        "TOO_MANY_REQUESTS",
        {
          code: "TOO_MANY_SIGN_IN_ATTEMPTS",
          message: "Too many sign-in attempts. Please try again later.",
        },
        { "Retry-After": String(reservation.retryAfter) },
      );
    }
    if (reservation.reserved && reservation.bucketKey) {
      return {
        context: { signInRateLimitBucket: reservation.bucketKey },
      };
    }
    return;
  }

  // `/reset-password` has no session: note whose token it is before Better Auth
  // consumes it, for the revocation ahead of the password write.
  if (ctx.path === RESET_PASSWORD) {
    const token =
      (ctx.body as { token?: unknown } | undefined)?.token ||
      (ctx.query as { token?: unknown } | undefined)?.token;
    if (typeof token !== "string") return;
    const verification =
      await ctx.context.internalAdapter.findVerificationValue(
        `reset-password:${token}`,
      );
    if (!verification) return;
    return { context: { passwordResetUserId: verification.value } };
  }

  // Always revoke other web sessions server-side on password change,
  // regardless of what the client passed for `revokeOtherSessions`.
  if (
    ctx.path === CHANGE_PASSWORD &&
    ctx.body &&
    typeof ctx.body === "object"
  ) {
    return {
      context: {
        body: {
          ...(ctx.body as Record<string, unknown>),
          revokeOtherSessions: true,
        },
      },
    };
  }

  return handleBeforeSignUp(ctx);
});

export const afterAuthRequest = createAuthMiddleware(async (ctx) => {
  if (ctx.path === SIGN_IN_EMAIL) {
    const bucketKey = signInBucketOf(ctx);
    if (!bucketKey) return;

    const returned = ctx.context.returned;
    if (!isApiErrorLike(returned)) {
      await clearSignInAccountRateLimitByKey(bucketKey);
      return;
    }

    // Only failed credential checks (401) consume the per-account budget.
    // Validation errors (400), verified-password-but-unverified-email (403),
    // and server errors release the reserved slot.
    if (returned.statusCode !== 401) {
      await releaseSignInAccountAttempt(bucketKey);
    }
    return;
  }

  return handleAfterSignUp(ctx);
});
