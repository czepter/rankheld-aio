import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectNotificationContextRow } from "#server/repositories/project.repo";
import { runRankingSummaryForProject } from "#server/services/notifications/ranking-summary";

// The weekly summary of a project whose owner switched the mails off: it asks
// the switch before it reads a single row, reserves nothing and sends nothing.

const teams = vi.hoisted(() => ({ enabled: true }));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => teams.enabled,
}));
const tracked = vi.hoisted(() => ({
  listActiveSerpKeywordIdsByProject: vi.fn(async () => []),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => tracked);
vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn() }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));

const context: ProjectNotificationContextRow = {
  projectId: 1,
  projectCuid: "proj_1",
  projectName: "meinshop.de",
  rootUrl: "https://meinshop.de/",
  ownerEmail: "owner@example.com",
  mailsEnabled: false,
  weeklyReportEnabled: true,
  ownerName: "Owner",
  ownerLocale: "de",
};

function deps() {
  return {
    reserve: vi.fn(async () => true),
    release: vi.fn(async () => undefined),
    send: vi.fn(async () => undefined),
    today: "2026-12-21",
  };
}

beforeEach(() => {
  teams.enabled = true;
  tracked.listActiveSerpKeywordIdsByProject.mockClear();
});

describe("runRankingSummaryForProject: the owner switched the mails off", () => {
  it("reads nothing, reserves nothing and sends nothing", async () => {
    const d = deps();

    expect(await runRankingSummaryForProject(context, d as never)).toEqual({
      status: "skipped",
      reason: "mails_off",
    });
    expect(d.reserve).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
    expect(tracked.listActiveSerpKeywordIdsByProject).not.toHaveBeenCalled();
  });

  it("goes on while teams are off, because nobody could switch it on", async () => {
    teams.enabled = false;
    const d = deps();

    const result = await runRankingSummaryForProject(context, d as never);

    expect(result).not.toEqual({ status: "skipped", reason: "mails_off" });
    expect(tracked.listActiveSerpKeywordIdsByProject).toHaveBeenCalled();
  });

  it("goes on with the switch on", async () => {
    const d = deps();

    const result = await runRankingSummaryForProject(
      { ...context, mailsEnabled: true },
      d as never,
    );

    expect(result).not.toEqual({ status: "skipped", reason: "mails_off" });
    expect(tracked.listActiveSerpKeywordIdsByProject).toHaveBeenCalled();
  });
});
