// The traffic light over audit runs (RANKH-91). TEST_DATABASE_URL only; the
// site and the mail are fakes.

import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { auditFindings, auditRuns } from "#server/db/schema.postgres";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUserForVerification,
} from "#server/test/factories";
import { fakeSite, type Route, type Routes } from "#server/test/fake-site";
import { describeIntegration, truncateAll } from "#server/test/harness";

const google = vi.hoisted(() => ({ fetchSites: vi.fn() }));
vi.mock("#server/services/gsc/connections", () => google);

const queue = vi.hoisted(() => ({
  enqueueRun: vi.fn(async () => {}),
  removeRunJob: vi.fn(async () => {}),
  hasRunJob: vi.fn(async () => false),
}));
vi.mock("#server/services/audit/queue", () => queue);

const mail = vi.hoisted(() => ({
  sendEmail: vi.fn(async (_args: unknown) => {}),
}));
vi.mock("#server/emails/send", () => mail);

const { runAudit } = await import("#server/services/audit/crawler");
const runs = await import("#server/services/audit/runs");
const schedules = await import("#server/services/audit/schedule");
const history = await import("#server/services/website-check/history");
const { removeRunData } = await import("#server/services/audit/finish");
const { getWebsiteCheckList } =
  await import("#server/services/website-check/list");
const targets = await import("#server/services/website-check/targets");

const url = (path: string) => `https://www.example.com${path}`;

function page(title: string, links: string[] = []): Route {
  const anchors = links.map((link) => `<a href="${link}">${link}</a>`).join("");
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>${title}</title></head><body><h1>Heading</h1><p>Some words.</p>${anchors}</body></html>`,
  };
}

const CLEAN: Routes = {
  [url("/")]: page("The start page of the studio", ["/a"]),
  [url("/a")]: page("Another page of the studio", ["/"]),
};
/** `/a` loses its title (critical). */
const BROKEN: Routes = { ...CLEAN, [url("/a")]: page("", ["/"]) };
/** `/a` answers with an error, so its content cannot be judged. */
const DOWN: Routes = { ...CLEAN, [url("/a")]: { status: 500, body: "down" } };

let userId: string;
let projectCuid: string;
let projectId: number;

async function crawl(routes: Routes, trigger: "manual" | "schedule") {
  const view = await runs.startAuditRun(
    userId,
    projectCuid,
    {},
    { renderAvailable: false, trigger },
  );
  const [row] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.cuid, view.cuid));
  return (await runAudit(row!.id, {
    fetch: fakeSite(routes).fetch,
    waitForSlot: async () => {},
    sleep: async () => {},
    publish: async () => {},
  }))!;
}

const sent = () =>
  mail.sendEmail.mock.calls.map(
    (call) =>
      call[0] as {
        template: string;
        props: {
          total: number;
          checks: { critical?: boolean; link: string }[];
        };
      },
  );

describeIntegration("traffic light history", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
    const user = await makeUserForVerification({ locale: "de" });
    userId = user.id;
    const project = await makeProject({ userId, rootUrl: url("/") });
    projectCuid = project.cuid;
    projectId = project.id;
    await makeGscProperty({
      projectId: project.id,
      userId,
      propertyUrl: "sc-domain:example.com",
    });
    google.fetchSites.mockResolvedValue([
      { siteUrl: "sc-domain:example.com", verified: true },
    ]);
  });

  it("is empty before the first audit", async () => {
    await expect(history.getLatestStates(userId, projectCuid)).resolves.toEqual(
      { run: null, pages: [] },
    );
  });

  it("records each page's light and keeps it when the run is pruned", async () => {
    const clean = await crawl(CLEAN, "manual");
    await crawl(BROKEN, "manual");
    await removeRunData(clean.id);
    expect(
      await db
        .select()
        .from(auditFindings)
        .where(eq(auditFindings.runId, clean.id)),
    ).toEqual([]);

    const page = await history.getPageHistory(userId, projectCuid, url("/a"));
    expect(
      page.runs.map((run) => [run.light, run.states["missing-title"]]),
    ).toEqual([
      ["red", "red"],
      [expect.any(String), "green"],
    ]);

    const check = await history.getCheckHistory(
      userId,
      projectCuid,
      "missing-title",
    );
    expect(check.runs.map(({ red, green }) => ({ red, green }))).toEqual([
      { red: 1, green: 1 },
      { red: 0, green: 2 },
    ]);
  });

  it("calls what could not be judged unchecked, not green", async () => {
    await crawl(DOWN, "manual");

    const latest = await history.getLatestStates(userId, projectCuid);
    const down = latest.pages.find((entry) => entry.url === url("/a"))!;
    expect(down.states["server-error"]).toBe("red");
    expect(down.states["missing-title"]).toBe("unchecked");
    expect(down.states["duplicate-title"]).toBe("unchecked");
  });

  it("lists the pages of the last audit, worst first, with their past lights", async () => {
    const other = await makeUserForVerification({});
    await expect(getWebsiteCheckList(userId, projectCuid)).resolves.toEqual({
      run: null,
      counts: { pages: 0, red: 0, yellow: 0, green: 0 },
      pages: [],
    });

    const page = await makePage({
      projectId,
      url: url("/a"),
      statusCode: 200,
    });
    await crawl(CLEAN, "manual");
    await crawl(BROKEN, "manual");
    await targets.savePageTarget(userId, projectCuid, page.cuid, {
      keyword: "Fotograf",
      place: "Jena",
    });

    const list = await getWebsiteCheckList(userId, projectCuid);

    expect(list.counts.pages).toBe(2);
    expect(list.counts.red).toBe(1);
    const [worst] = list.pages;
    expect(worst).toMatchObject({
      url: url("/a"),
      pageId: page.cuid,
      light: "red",
      target: { keyword: "Fotograf", place: "Jena" },
      suggestion: null,
    });
    expect(worst!.open[0]).toBe("missing-title");
    expect(worst!.history).toHaveLength(2);
    expect(worst!.history.at(-1)).toBe("red");

    await expect(
      getWebsiteCheckList(other.id, projectCuid),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("refuses another user and an unknown check", async () => {
    const other = await makeUserForVerification({});
    await expect(
      history.getLatestStates(other.id, projectCuid),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      history.getCheckHistory(userId, projectCuid, "nope"),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("mails every worsening once when the schedule asks for it", async () => {
    await schedules.putAuditSchedule(
      userId,
      projectCuid,
      {
        enabled: true,
        frequency: "weekly",
        options: {},
        notifyOnNewCritical: false,
        notifyOnWorsening: true,
      },
      { renderAvailable: false },
    );
    await crawl(CLEAN, "schedule");
    expect(mail.sendEmail).not.toHaveBeenCalled();

    // A title too short is only a hint: it still is a worsening.
    const hinted: Routes = { ...CLEAN, [url("/a")]: page("Hi", ["/"]) };
    const run = await crawl(hinted, "schedule");
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ template: "AuditWorsened" });
    expect(sent()[0]!.props.checks).toEqual([
      expect.objectContaining({
        critical: false,
        count: 1,
        link: expect.stringContaining(
          `/onpage/audit/${run.cuid}?tab=issues&check=title-too-short`,
        ),
      }),
    ]);

    // Staying as bad is no news, and an outage in between changes nothing.
    await crawl(hinted, "schedule");
    expect(sent()).toHaveLength(1);
  });

  it("does not mail worsenings unless asked", async () => {
    const { schedule } = await schedules.putAuditSchedule(
      userId,
      projectCuid,
      { enabled: true, frequency: "weekly", options: {} },
      { renderAvailable: false },
    );
    expect(schedule.notifyOnWorsening).toBe(false);
  });
});
