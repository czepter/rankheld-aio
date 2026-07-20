// Dev-only auto-login: signs the caller in as a fixed local dev account
// without a password. Backed by Better Auth's testUtils plugin (ctx.test.login),
// which is only registered on the auth instance when import.meta.dev is true
// (see server/utils/auth.ts) — this route 404s outside development so it can
// never be reachable in a production build.
import { eq } from "drizzle-orm";

import { db, schema } from "../../db";

const DEV_LOGIN_EMAIL = "christian@czepter.de";

export default defineEventHandler(async (event) => {
  if (!import.meta.dev || process.env.NODE_ENV === "production") {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  const [user] = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(eq(schema.user.email, DEV_LOGIN_EMAIL))
    .limit(1);

  if (!user) {
    throw createError({
      statusCode: 404,
      statusMessage: `Dev user ${DEV_LOGIN_EMAIL} not found`,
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
  type AuthContextWithTestUtils = { test: { login: (opts: { userId: string }) => Promise<{ cookies: TestLoginCookie[] }> } };

  const ctx = (await auth.$context) as unknown as AuthContextWithTestUtils;
  const { cookies } = await ctx.test.login({ userId: user.id });

  for (const cookie of cookies) {
    setCookie(event, cookie.name, cookie.value, {
      path: cookie.path ?? "/",
      httpOnly: cookie.httpOnly ?? true,
      secure: cookie.secure ?? false,
      sameSite: cookie.sameSite?.toLowerCase() as "lax" | "strict" | "none" | undefined,
      expires: cookie.expires ? new Date(cookie.expires * 1000) : undefined,
    });
  }

  return { ok: true };
});
