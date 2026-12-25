import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditRuns,
  auditSchedules,
  projects,
} from "#server/db/schema.postgres";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  makeGscProperty,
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

type Sent = {
  props: { link: string; checks: { link: string }[] };
};
const mail = vi.hoisted(() => ({
  sendEmail: vi.fn(async (_args: unknown) => {}),
}));
vi.mock("#server/emails/send", () => mail);

const { runAudit } = await import("#server/services/audit/crawler");
const runs = await import("#server/services/audit/runs");
const schedules = await import("#server/services/audit/schedule");

const url = (path: string) => `https://www.example.com${path}`;

/** A page with exactly this title; an empty one is a critical finding. */
function page(title: string, links: string[] = []): Route {
  const anchors = links.map((link) => `<a href="${link}">${link}</a>`).join("");
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>${title}</title></head><body><h1>Heading</h1><p>Some words.</p>${anchors}</body></html>`,
  };
}

const CLEAN: Routes = {
  [url("/")]: page("The start page", ["/a"]),
  [url("/a")]: page("Another page here"),
};
const BROKEN: Routes = { ...CLEAN, [url("/a")]: page("") };

let userId: string;
let projectCuid: string;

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

const schedule = (notifyOnNewCritical?: boolean) =>
  schedules.putAuditSchedule(
    userId,
    projectCuid,
    {
      enabled: true,
      frequency: "weekly",
      options: {},
      notifyOnNewCritical,
    },
    { renderAvailable: false },
  );

describeIntegration("mail on new critical findings", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
    const user = await makeUserForVerification({ locale: "de" });
    userId = user.id;
    const project = await makeProject({ userId, rootUrl: url("/") });
    projectCuid = project.cuid;
    await makeGscProperty({
      projectId: project.id,
      userId,
      propertyUrl: "sc-domain:example.com",
    });
    google.fetchSites.mockResolvedValue([
      { siteUrl: "sc-domain:example.com", verified: true },
    ]);
  });

  it("starts runs with Lighthouse on when the service is configured, off when not", async () => {
    const stored = async (cuid: string) =>
      (await db.select().from(auditRuns).where(eq(auditRuns.cuid, cuid)))[0]!
        .options.lighthouse;
    await db.delete(auditRuns);

    const without = await runs.startAuditRun(
      userId,
      projectCuid,
      {},
      { renderAvailable: false },
    );
    expect(await stored(without.cuid)).toBe("off");
    await db.delete(auditRuns);

    const withService = await runs.startAuditRun(
      userId,
      projectCuid,
      {},
      { renderAvailable: true },
    );
    expect(await stored(withService.cuid)).toBe("auto");
    await db.delete(auditRuns);

    const chosen = await runs.startAuditRun(
      userId,
      projectCuid,
      { lighthouse: "off" },
      { renderAvailable: true },
    );
    expect(await stored(chosen.cuid)).toBe("off");
  });

  it("is on unless switched off, and stays off when not named", async () => {
    expect((await schedule()).schedule.notifyOnNewCritical).toBe(true);
    expect((await schedule(false)).schedule.notifyOnNewCritical).toBe(false);
    expect((await schedule()).schedule.notifyOnNewCritical).toBe(false);
    const [row] = await db.select().from(auditSchedules);
    expect(row!.notifyOnNewCritical).toBe(false);
  });

  it("mails the owner once about a scheduled run with a new critical finding", async () => {
    await schedule();
    await crawl(CLEAN, "schedule");
    const run = await crawl(BROKEN, "schedule");

    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    const args = mail.sendEmail.mock.calls[0]![0] as Sent;
    expect(args).toMatchObject({
      template: "AuditCritical",
      locale: "de",
      props: { total: 1, checks: [{ count: 1 }] },
    });
    expect(args.props.link).toContain(
      `/onpage/audit/${run.cuid}?tab=issues&severity=critical`,
    );
    expect(args.props.checks[0]!.link).toContain("check=missing-title");
  });

  // RANKH-155: a blocked run is no longer compared, but its new critical
  // findings are still mailed, as before.
  it("still mails a new critical finding of a blocked scheduled run", async () => {
    await schedule();
    await crawl(CLEAN, "schedule");
    const run = await crawl({ [url("/")]: { status: 401 } }, "schedule");

    expect(run.status).toBe("blocked");
    expect(run.summary?.comparison).toBeUndefined();
    expect(run.summary?.skippedComparison).toBeDefined();
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    expect(mail.sendEmail.mock.calls[0]![0]).toMatchObject({
      template: "AuditCritical",
      props: { checks: [{ count: 1 }] },
    });
    expect(
      (mail.sendEmail.mock.calls[0]![0] as Sent).props.checks[0]!.link,
    ).toContain("check=blocked-page");
  });

  it("says nothing about findings that were there before", async () => {
    await schedule();
    // The first run has nothing to be compared with.
    await crawl(BROKEN, "schedule");
    await crawl(BROKEN, "schedule");

    expect(mail.sendEmail).not.toHaveBeenCalled();
  });

  it("says nothing about a manual run", async () => {
    await schedule();
    await crawl(CLEAN, "schedule");
    await crawl(BROKEN, "manual");

    expect(mail.sendEmail).not.toHaveBeenCalled();
  });

  it("says nothing when switched off", async () => {
    await schedule(false);
    await crawl(CLEAN, "schedule");
    await crawl(BROKEN, "schedule");

    expect(mail.sendEmail).not.toHaveBeenCalled();
  });

  it("says nothing while the owner switched the project's mails off", async () => {
    await updateInstanceSettings(userId, { "teams.enabled": true });
    await db
      .update(projects)
      .set({ mailsEnabled: false })
      .where(eq(projects.cuid, projectCuid));
    await schedule();
    await crawl(CLEAN, "schedule");
    const run = await crawl(BROKEN, "schedule");

    expect(run.status).toBe("completed");
    expect(mail.sendEmail).not.toHaveBeenCalled();
  });

  it("mails a muted project again while teams are off", async () => {
    await db
      .update(projects)
      .set({ mailsEnabled: false })
      .where(eq(projects.cuid, projectCuid));
    await schedule();
    await crawl(CLEAN, "schedule");
    await crawl(BROKEN, "schedule");

    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("lets the run end when the mail cannot be sent", async () => {
    await schedule();
    await crawl(CLEAN, "schedule");
    mail.sendEmail.mockRejectedValueOnce(new Error("smtp down"));

    expect((await crawl(BROKEN, "schedule")).status).toBe("completed");
  });
});
