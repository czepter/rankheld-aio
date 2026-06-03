import { createId } from "@paralleldrive/cuid2";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { db } from "#server/db";

function normalizeRootUrl(value: string) {
  const trimmed = value.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const url = new URL(withProtocol);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const body = await readBody<{ name?: string; rootUrl?: string; url?: string }>(
    event,
  );
  const inputUrl = body.rootUrl ?? body.url;
  if (!inputUrl) {
    throw createError({ statusCode: 400, message: "rootUrl is required" });
  }

  let rootUrl: string;
  try {
    rootUrl = normalizeRootUrl(inputUrl);
  } catch {
    throw createError({ statusCode: 400, message: "Invalid rootUrl" });
  }

  const name = body.name?.trim() || new URL(rootUrl).hostname;
  const rows = await db
    .insert(projects)
    .values({
      cuid: createId(),
      userId: session.user.id,
      name,
      rootUrl,
    })
    .returning();

  const project = rows[0];
  if (!project) {
    throw createError({ statusCode: 500, message: "Failed to create project" });
  }

  return {
    project: {
      id: project.cuid,
      name: project.name,
      domain: project.rootUrl,
    },
  };
});
