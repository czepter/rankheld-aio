import { db } from "#server/db";
import {
  projects,
  sitemapFetchEvents,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";
import { and, desc, eq, inArray } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { buildDetectedSitemapRows } from "#server/utils/sitemap-display-rows";
import {
  detectSitemapUrls,
  inspectSitemapUrl,
} from "#server/utils/sitemap-detection";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

type SitemapStatus = "ok" | "warn" | "error";

type ProjectRow = {
  id: number;
  rootUrl: string;
};

type SitemapFetchRow = {
  sitemapId: string;
  capturedAt: Date;
  fetchStatus: string;
  urlCount: number | null;
};

type SitemapMembershipRow = {
  sitemapId: string;
  pageUrl: string;
  event: string;
};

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

  const project = projectRows[0] as ProjectRow;

  const fetchRows = await db
    .select()
    .from(sitemapFetchEvents)
    .where(eq(sitemapFetchEvents.projectId, project.id))
    .orderBy(desc(sitemapFetchEvents.capturedAt))
    .execute();

  const typedFetchRows = fetchRows as SitemapFetchRow[];

  if (typedFetchRows.length === 0) {
    const detectedSitemaps = await detectSitemapUrls(project.rootUrl);
    const inspectedAt = new Date();
    const inspectedSitemaps = await Promise.all(
      detectedSitemaps.map(async (sitemap) => ({
        ...sitemap,
        inspection: await inspectSitemapUrl(sitemap.url),
      })),
    );

    return {
      sitemaps: buildDetectedSitemapRows(inspectedSitemaps, inspectedAt, (url) =>
        projectSitemapCuid(cuid as string, url),
      ),
    };
  }

  const latestBySitemap = new Map<string, SitemapFetchRow>();
  for (const row of typedFetchRows) {
    if (!latestBySitemap.has(row.sitemapId)) {
      latestBySitemap.set(row.sitemapId, row);
    }
  }

  const sitemapIds = Array.from(latestBySitemap.keys());

  const membershipRows = await db
    .select()
    .from(sitemapUrlMembershipEvents)
    .where(
      and(
        eq(sitemapUrlMembershipEvents.projectId, project.id),
        inArray(sitemapUrlMembershipEvents.sitemapId, sitemapIds),
      ),
    )
    .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
    .execute();

  const latestMembershipByKey = new Map<string, "add" | "remove">();

  const typedMembershipRows = membershipRows as SitemapMembershipRow[];

  for (const row of typedMembershipRows) {
    const key = `${row.sitemapId}::${row.pageUrl}`;
    if (!latestMembershipByKey.has(key)) {
      latestMembershipByKey.set(key, row.event === "remove" ? "remove" : "add");
    }
  }

  const indexedBySitemap = new Map<string, number>();
  for (const [key, state] of latestMembershipByKey.entries()) {
    if (state !== "add") continue;
    const sitemapId = key.split("::")[0];
    if (!sitemapId) continue;
    indexedBySitemap.set(sitemapId, (indexedBySitemap.get(sitemapId) ?? 0) + 1);
  }

  const sitemaps = sitemapIds
    .map((sitemapId) => {
      const latest = latestBySitemap.get(sitemapId)!;
      const discovered = latest.urlCount ?? 0;
      const indexed = indexedBySitemap.get(sitemapId) ?? 0;

      let status: SitemapStatus = "ok";
      if (latest.fetchStatus !== "ok") {
        status = "error";
      } else if (indexed < discovered) {
        status = "warn";
      }

      return {
        url: sitemapId,
        cuid: projectSitemapCuid(cuid as string, sitemapId),
        isIndex: false,
        submitted: latest.capturedAt.toISOString().split("T")[0],
        lastRead: latest.capturedAt.toISOString().split("T")[0],
        discovered,
        indexed,
        status,
        source: "Eingetragen",
      };
    })
    .sort((a, b) => a.url.localeCompare(b.url));

  return { sitemaps };
});
