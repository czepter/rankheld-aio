import { db } from "#server/db";
import { projects, pages, cwvRuns } from "#server/db/schema.postgres";
import { and, desc, eq } from "drizzle-orm";
import { auth } from "#server/utils/auth";

type CwvStatus = "good" | "needs-improvement" | "poor";

type ProjectRow = {
  id: number;
};

type CwvRunRow = {
  pageId: number;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
};

type ProjectPageRow = {
  id: number;
  url: string;
};

function getLcpStatus(value: number): CwvStatus {
  if (value <= 2.5) return "good";
  if (value <= 4) return "needs-improvement";
  return "poor";
}

function getInpStatus(value: number): CwvStatus {
  if (value <= 200) return "good";
  if (value <= 500) return "needs-improvement";
  return "poor";
}

function getClsStatus(value: number): CwvStatus {
  if (value <= 0.1) return "good";
  if (value <= 0.25) return "needs-improvement";
  return "poor";
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) {
    throw createError({ statusCode: 404 });
  }

  const projectId = (projectRows[0] as ProjectRow).id;

  const runRows = await db
    .select()
    .from(cwvRuns)
    .where(eq(cwvRuns.projectId, projectId))
    .orderBy(desc(cwvRuns.capturedAt))
    .execute();

  const projectPages = await db
    .select()
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .execute();

  const typedProjectPages = projectPages as ProjectPageRow[];

  const pageUrlById = new Map<number, string>();
  for (const page of typedProjectPages) {
    pageUrlById.set(page.id, page.url);
  }

  const typedRunRows = runRows as CwvRunRow[];

  const latestPerPage = new Map<number, CwvRunRow>();

  for (const row of typedRunRows) {
    if (!latestPerPage.has(row.pageId)) {
      latestPerPage.set(row.pageId, row);
    }
  }

  const cwvData = Array.from(latestPerPage.values())
    .map((row) => {
      const lcp = row.lcp ?? 0;
      const inp = row.inp ?? 0;
      const cls = row.cls ?? 0;

      return {
        url: pageUrlById.get(row.pageId) ?? "",
        lcp: Math.round(lcp * 100) / 100,
        lcpStatus: getLcpStatus(lcp),
        inp: Math.round(inp),
        inpStatus: getInpStatus(inp),
        cls: Math.round(cls * 1000) / 1000,
        clsStatus: getClsStatus(cls),
      };
    })
    .filter((row) => row.url.length > 0)
    .sort((a, b) => a.url.localeCompare(b.url));

  return { cwvData };
});
