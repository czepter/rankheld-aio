import { z } from "zod";

import { auth } from "#server/utils/auth";
import {
  parseUserPropertyKey,
  setUserPropertyValue,
} from "#server/services/users/properties";

const bodySchema = z
  .object({
    value: z.unknown(),
  })
  .strict()
  .refine((body) => Object.hasOwn(body, "value"), {
    message: "Missing value",
    path: ["value"],
  });

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const key = parseUserPropertyKey(getRouterParam(event, "key"));
  if (!key) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  return {
    key,
    value: await setUserPropertyValue({
      key,
      userId: session.user.id,
      value: body.data.value,
    }),
  };
});
