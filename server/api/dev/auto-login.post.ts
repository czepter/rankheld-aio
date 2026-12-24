// Dev-only auto-login: signs the caller in as the local dev account
// named by DEV_LOGIN_EMAIL, without a password. Backed by Better Auth's testUtils plugin (ctx.test.login),
// which is only registered on the auth instance when import.meta.dev is true
// (see server/utils/auth.ts) — this route 404s outside development so it can
// never be reachable in a production build.
import { findDevLoginUserId } from "#server/services/auth/dev-login";

export default defineEventHandler(async (event) => {
  if (!import.meta.dev || process.env.NODE_ENV === "production") {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  const devLoginEmail = process.env.DEV_LOGIN_EMAIL;

  if (!devLoginEmail) {
    throw createError({
      statusCode: 404,
      statusMessage: "DEV_LOGIN_EMAIL is not set",
    });
  }

  const userId = await findDevLoginUserId(devLoginEmail);

  if (!userId) {
    throw createError({
      statusCode: 404,
      statusMessage: `Dev user ${devLoginEmail} not found`,
    });
  }

  type TestLoginCookie = {
    name: string;
    value: string;
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "Lax" | "Strict" | "None";
    expires?: number;
  };
  type AuthContextWithTestUtils = {
    test: {
      login: (opts: {
        userId: string;
      }) => Promise<{ cookies: TestLoginCookie[] }>;
    };
  };

  const ctx = (await auth.$context) as unknown as AuthContextWithTestUtils;
  const { cookies } = await ctx.test.login({ userId });

  for (const cookie of cookies) {
    setCookie(event, cookie.name, cookie.value, {
      path: cookie.path ?? "/",
      httpOnly: cookie.httpOnly ?? true,
      secure: cookie.secure ?? false,
      sameSite: cookie.sameSite?.toLowerCase() as
        "lax" | "strict" | "none" | undefined,
      expires: cookie.expires ? new Date(cookie.expires * 1000) : undefined,
    });
  }

  return { ok: true };
});
