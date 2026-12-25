import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RankingAlertProps } from "#server/emails/templates/rankingAlert";
import type { ProjectNotificationContextRow } from "#server/repositories/project.repo";
import { runRankingAlertsForProject } from "#server/services/notifications/ranking-alerts";
import { withStoredOwn } from "#server/test/own-position-rows";

// The whole alert path without a database: the real candidate loader, the real
// DTO builder of the listing, the freshness rule and the alert rules, over an
// in-memory copy of the four tables they read. A query is one request to
// Google through DataForSEO, a measurement is the stored result of a unit for
// one day (one ranking row here).

type Tracking = {
  id: number;
  cuid: string;
  projectId: number;
  serpKeywordId: number;
  keyword: string;
  normalizedKeyword: string;
  active: boolean;
  activatedAt: Date;
  alertEvaluatedThrough: string | null;
};
type Ranking = {
  serpKeywordId: number;
  date: string;
  items: { rank: number; url: string; domain: string; title: string }[];
  features: string[];
  fetchedAt: Date;
};

const db = vi.hoisted(() => ({
  trackings: [] as Tracking[],
  rankings: [] as Ranking[],
  statuses: [] as { serpKeywordId: number; date: string; status: string }[],
  openTaskUnits: new Set<number>(),
}));

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/dataforseo-location.repo", () => ({
  listByCodes: async () => [],
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProjectOrderedByCreatedAtDesc: async () =>
    db.trackings.map((t) => ({
      ...t,
      source: "manual",
      targetPageId: null,
      targetPageUrl: null,
      groupId: null,
      fetchFrequency: "medium",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    })),
  // Same contract as the repository: the marker only ever moves forward.
  advanceAlertEvaluatedThrough: async (
    entries: { id: number; date: string }[],
  ) => {
    for (const { id, date } of entries) {
      const t = db.trackings.find((row) => row.id === id)!;
      if (t.alertEvaluatedThrough === null || date > t.alertEvaluatedThrough)
        t.alertEvaluatedThrough = date;
    }
  },
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  recentRankingsLowerBound: () => "2000-01-01",
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listSummariesSince: async (ids: number[], domain: string, since: string) =>
    withStoredOwn(
      db.rankings
        .filter((r) => ids.includes(r.serpKeywordId) && r.date >= since)
        .sort((a, b) => b.date.localeCompare(a.date)),
      domain,
    ),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async (ids: number[], from: string, to: string) =>
    db.statuses.filter(
      (m) => ids.includes(m.serpKeywordId) && m.date >= from && m.date <= to,
    ),
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findOpenSerpKeywordIds: async (ids: number[]) =>
    ids
      .filter((id) => db.openTaskUnits.has(id))
      .map((serpKeywordId) => ({ serpKeywordId })),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async (ids: number[]) =>
    ids.map((id) => ({
      id,
      keyword: `kw ${id}`,
      normalizedKeyword: `kw ${id}`,
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    })),
  findVolumesByNormalizedKeywords: async () => [],
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [],
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: async () => [],
  listRulesByGroupIds: async () => [],
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: async () => [],
}));
vi.mock("#server/repositories/project.repo", () => ({
  listNotificationContexts: async () => [],
}));
vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn() }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));
const teams = vi.hoisted(() => ({ enabled: true }));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => teams.enabled,
}));

const DOMAIN = "meinshop.de";
const context: ProjectNotificationContextRow = {
  projectId: 1,
  projectCuid: "proj_1",
  projectName: DOMAIN,
  rootUrl: `https://${DOMAIN}/`,
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  weeklyReportEnabled: true,
  ownerName: "Owner",
  ownerLocale: "de",
};

let nextTrackingId = 1;

function track(over: Partial<Tracking> = {}): Tracking {
  const id = nextTrackingId++;
  const tracking: Tracking = {
    id,
    cuid: `tk_${id}`,
    projectId: 1,
    serpKeywordId: 100 + id,
    keyword: `kw ${100 + id}`,
    normalizedKeyword: `kw ${100 + id}`,
    active: true,
    activatedAt: new Date("2026-01-01T00:00:00.000Z"),
    alertEvaluatedThrough: null,
    ...over,
  };
  db.trackings.push(tracking);
  return tracking;
}

/** Store one measured day; `position: null` means our domain is not on the page. */
function measure(
  unit: Tracking,
  date: string,
  position: number | null,
  fetchedAt = new Date(`${date}T04:00:00.000Z`),
) {
  const items = [
    { rank: 1, url: "https://other.de/", domain: "other.de", title: "x" },
  ];
  if (position !== null)
    items.push({
      rank: position,
      url: `https://${DOMAIN}/p`,
      domain: DOMAIN,
      title: "own",
    });
  db.rankings = db.rankings.filter(
    (r) => !(r.serpKeywordId === unit.serpKeywordId && r.date === date),
  );
  db.rankings.push({
    serpKeywordId: unit.serpKeywordId,
    date,
    items,
    features: [],
    fetchedAt,
  });
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** One nightly run at 06:15 UTC. Redis is a real set of keys, cleared by day. */
function harness() {
  const sent: RankingAlertProps[] = [];
  const keys = new Set<string>();
  let failNextSend = false;
  let failNextAdvance = false;

  const run = async (day: string, project = context) =>
    runRankingAlertsForProject(project, {
      now: () => new Date(`${day}T06:15:00.000Z`),
      reserve: async (key) => {
        if (keys.has(key)) return false;
        keys.add(key);
        return true;
      },
      release: async (key) => {
        keys.delete(key);
      },
      send: (async ({ props }: { props: RankingAlertProps }) => {
        if (failNextSend) {
          failNextSend = false;
          throw new Error("smtp down");
        }
        sent.push(props);
      }) as never,
      ...(failNextAdvance
        ? {
            advance: async () => {
              failNextAdvance = false;
              throw new Error("db gone after the send");
            },
          }
        : {}),
    });

  return {
    sent,
    keys,
    run,
    failSend: () => {
      failNextSend = true;
    },
    failAdvance: () => {
      failNextAdvance = true;
    },
  };
}

beforeEach(() => {
  db.trackings = [];
  db.rankings = [];
  db.statuses = [];
  db.openTaskUnits = new Set();
  nextTrackingId = 1;
  teams.enabled = true;
});

describe("runRankingAlertsForProject: the owner switched the mails off", () => {
  const muted = { ...context, mailsEnabled: false };

  function jump() {
    const unit = track({ alertEvaluatedThrough: "2026-10-25" });
    measure(unit, "2026-10-25", 12);
    measure(unit, "2026-11-02", 25);
    return unit;
  }

  it("sends nothing, reserves nothing and moves the markers on", async () => {
    const unit = jump();
    const h = harness();

    expect(await h.run("2026-11-02", muted)).toEqual({
      status: "skipped",
      reason: "mails_off",
    });
    expect(h.sent).toHaveLength(0);
    expect(h.keys.size).toBe(0);
    expect(unit.alertEvaluatedThrough).toBe("2026-11-02");
  });

  it("does not mail the old jump once the switch is on again", async () => {
    jump();
    const h = harness();
    await h.run("2026-11-02", muted);

    expect(await h.run("2026-11-03")).toEqual({
      status: "skipped",
      reason: "no_alerts",
    });
    expect(h.sent).toHaveLength(0);
  });

  it("mails again while teams are off, because nobody could switch it on", async () => {
    jump();
    teams.enabled = false;
    const h = harness();

    expect(await h.run("2026-11-02", muted)).toEqual({
      status: "sent",
      alerts: 1,
    });
    expect(h.sent).toHaveLength(1);
  });

  it("mails with the switch on", async () => {
    jump();
    const h = harness();
    expect(await h.run("2026-11-02")).toEqual({ status: "sent", alerts: 1 });
  });
});

describe("runRankingAlertsForProject: the weekly report is switched off", () => {
  it("still mails the alert", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-10-25" });
    measure(unit, "2026-10-25", 12);
    measure(unit, "2026-11-02", 25);
    const h = harness();

    expect(
      await h.run("2026-11-02", { ...context, weeklyReportEnabled: false }),
    ).toEqual({ status: "sent", alerts: 1 });
    expect(h.sent).toHaveLength(1);
  });
});

describe("runRankingAlertsForProject: a weekly unit", () => {
  const DAY0 = "2026-11-02";

  function weeklyJump() {
    const unit = track({ alertEvaluatedThrough: "2026-10-25" });
    measure(unit, "2026-10-25", 12);
    measure(unit, DAY0, 25); // −13 places, no threshold line crossed
    return unit;
  }

  it("mails a jump once over the eight runs that still see the same pair", async () => {
    const unit = weeklyJump();
    const h = harness();

    const results = [];
    for (let n = 0; n < 8; n++) results.push(await h.run(addDays(DAY0, n)));

    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.alerts).toEqual([
      expect.objectContaining({
        kind: "drop",
        previousPosition: 12,
        position: 25,
        measuredOn: DAY0,
      }),
    ]);
    expect(results[0]).toEqual({ status: "sent", alerts: 1 });
    expect(results.slice(1).every((r) => r.status === "skipped")).toBe(true);
    expect(unit.alertEvaluatedThrough).toBe(DAY0);
  });

  it("stays silent on the ninth run when the next measurement did not move", async () => {
    const unit = weeklyJump();
    const h = harness();
    for (let n = 0; n < 8; n++) await h.run(addDays(DAY0, n));

    measure(unit, addDays(DAY0, 8), 25);
    expect(await h.run(addDays(DAY0, 8))).toEqual({
      status: "skipped",
      reason: "no_alerts",
    });
    expect(h.sent).toHaveLength(1);
    expect(unit.alertEvaluatedThrough).toBe(addDays(DAY0, 8));
  });

  it("mails again on the ninth run when the next measurement moved again", async () => {
    const unit = weeklyJump();
    const h = harness();
    for (let n = 0; n < 8; n++) await h.run(addDays(DAY0, n));

    measure(unit, addDays(DAY0, 8), 12);
    await h.run(addDays(DAY0, 8));
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]!.alerts[0]).toMatchObject({
      kind: "gain",
      previousPosition: 25,
      position: 12,
      measuredOn: addDays(DAY0, 8),
    });
  });
});

describe("runRankingAlertsForProject: a lost keyword", () => {
  it("reports the loss in one run only", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(unit, "2026-11-09", 7);
    measure(unit, "2026-11-10", null);
    const h = harness();

    await h.run("2026-11-10");
    await h.run("2026-11-11");
    await h.run("2026-11-12");

    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.alerts.map((a) => a.kind)).toEqual(["lost"]);
  });
});

describe("runRankingAlertsForProject: when the marker moves", () => {
  it("moves it when there was nothing to mail", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(unit, "2026-11-09", 5);
    measure(unit, "2026-11-10", 6);

    expect(await harness().run("2026-11-10")).toEqual({
      status: "skipped",
      reason: "no_alerts",
    });
    expect(unit.alertEvaluatedThrough).toBe("2026-11-10");
  });

  it("keeps it on a failed send and mails on the next run", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(unit, "2026-11-09", 5);
    measure(unit, "2026-11-10", 18);
    const h = harness();

    h.failSend();
    expect(await h.run("2026-11-10")).toEqual({
      status: "failed",
      reason: "send_failed",
    });
    expect(unit.alertEvaluatedThrough).toBe("2026-11-09");
    expect(h.keys.size).toBe(0);

    expect(await h.run("2026-11-11")).toEqual({ status: "sent", alerts: 1 });
    expect(h.sent[0]!.alerts[0]).toMatchObject({
      kind: "left_top10",
      measuredOn: "2026-11-10",
    });
    expect(unit.alertEvaluatedThrough).toBe("2026-11-10");
  });

  it("keeps it when the day's mail already went out, and reports the new measurement the next day", async () => {
    const first = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(first, "2026-11-09", 5);
    measure(first, "2026-11-10", 18);
    const h = harness();
    await h.run("2026-11-10");
    expect(h.sent).toHaveLength(1);

    // A chain that closes after the mail, picked up by a manual run that day.
    const late = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(late, "2026-11-09", 2);
    measure(late, "2026-11-10", 8);
    expect(await h.run("2026-11-10")).toEqual({
      status: "skipped",
      reason: "deduped",
    });
    expect(late.alertEvaluatedThrough).toBe("2026-11-09");

    h.keys.clear(); // the 20 h key expired
    await h.run("2026-11-11");
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]!.alerts.map((a) => a.keyword)).toEqual([late.keyword]);
  });

  it("mails the same alerts once more when the marker write fails after a successful send (at least once)", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(unit, "2026-11-09", 5);
    measure(unit, "2026-11-10", 18);
    const h = harness();

    h.failAdvance();
    expect(await h.run("2026-11-10")).toEqual({ status: "sent", alerts: 1 });
    expect(unit.alertEvaluatedThrough).toBe("2026-11-09");

    // Same day: the Redis key blocks a second mail.
    expect(await h.run("2026-11-10")).toMatchObject({ reason: "deduped" });
    // Next day: the accepted duplicate, then the marker catches up.
    h.keys.clear();
    await h.run("2026-11-11");
    expect(h.sent).toHaveLength(2);
    expect(unit.alertEvaluatedThrough).toBe("2026-11-10");
    await h.run("2026-11-12");
    expect(h.sent).toHaveLength(2);
  });
});

describe("runRankingAlertsForProject: settling and status", () => {
  it("holds a measurement back while a query is out, then reports it once", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(unit, "2026-11-09", 5);
    measure(unit, "2026-11-10", null); // first query missed us, recheck is out
    db.openTaskUnits.add(unit.serpKeywordId);
    const h = harness();

    expect(await h.run("2026-11-10")).toMatchObject({ reason: "no_alerts" });
    expect(unit.alertEvaluatedThrough).toBe("2026-11-09");

    // The recheck found us again on the same day.
    db.openTaskUnits.clear();
    measure(unit, "2026-11-10", 6, new Date("2026-11-10T06:40:00.000Z"));
    await h.run("2026-11-11");
    expect(h.sent).toHaveLength(0);
    expect(unit.alertEvaluatedThrough).toBe("2026-11-10");
  });

  it("raises nothing for a partial measurement", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09" });
    measure(unit, "2026-11-09", 5);
    measure(unit, "2026-11-10", null);
    db.statuses.push({
      serpKeywordId: unit.serpKeywordId,
      date: "2026-11-10",
      status: "partial",
    });

    await harness().run("2026-11-10");
    expect(unit.alertEvaluatedThrough).toBe("2026-11-09");
  });

  it("takes a paused tracking's new measurement over without an alert", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-11-09", active: false });
    measure(unit, "2026-11-09", 5);
    measure(unit, "2026-11-10", 25);
    const h = harness();

    await h.run("2026-11-10");
    expect(h.sent).toHaveLength(0);
    expect(unit.alertEvaluatedThrough).toBe("2026-11-10");
  });
});

describe("runRankingAlertsForProject: first run after the deploy", () => {
  it("mails no old pairs, only today's measurement, and initializes every marker", async () => {
    const existing = Array.from({ length: 50 }, (_, i) => {
      const unit = track();
      const last = addDays("2026-11-03", -(i % 7));
      measure(unit, addDays(last, -7), 3);
      measure(unit, last, 40); // a jump every old code path would mail
      return { unit, last };
    });
    const today = track();
    measure(today, "2026-11-03", 4);
    measure(today, "2026-11-10", 17);
    const h = harness();

    await h.run("2026-11-10");

    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.alerts.map((a) => a.keyword)).toEqual([today.keyword]);
    for (const { unit, last } of existing)
      expect(unit.alertEvaluatedThrough).toBe(last);
    expect(today.alertEvaluatedThrough).toBe("2026-11-10");

    await h.run("2026-11-11");
    expect(h.sent).toHaveLength(1);
  });
});

describe("runRankingAlertsForProject: re-entry and volatility", () => {
  it("mails the reported keyword as back in top 10 with its volatility", async () => {
    // Oldest first: unranked for a week, then 3, 6, 6, 6, 6, 7, 5, 13, 17, 9.
    const series = [
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      3,
      6,
      6,
      6,
      6,
      7,
      5,
      13,
      17,
      9,
    ];
    const unit = track({ alertEvaluatedThrough: "2026-12-14" });
    series.forEach((position, i) =>
      measure(unit, addDays("2026-11-29", i), position),
    );
    const last = addDays("2026-11-29", series.length - 1);
    expect(last).toBe("2026-12-15");
    const h = harness();

    await h.run(last);

    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.alerts).toEqual([
      expect.objectContaining({
        kind: "reentered_top10",
        previousPosition: 17,
        position: 9,
        volatility: { best: 3, worst: 17, unranked: false, measurements: 10 },
      }),
    ]);
  });

  it("leaves out a partial day, which says nothing about the keyword", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-12-14" });
    measure(unit, "2026-12-12", 4);
    measure(unit, "2026-12-13", null); // partial: depth ran out, not a loss
    db.statuses.push({
      serpKeywordId: unit.serpKeywordId,
      date: "2026-12-13",
      status: "partial",
    });
    measure(unit, "2026-12-14", 17);
    measure(unit, "2026-12-15", 9);
    const h = harness();

    await h.run("2026-12-15");

    expect(h.sent[0]!.alerts[0]).toMatchObject({ kind: "reentered_top10" });
    expect(h.sent[0]!.alerts[0]).not.toHaveProperty("volatility");
  });

  it("gives a keyword without earlier top 10 visits the new label", async () => {
    const unit = track({ alertEvaluatedThrough: "2026-12-14" });
    measure(unit, "2026-12-14", 17);
    measure(unit, "2026-12-15", 9);
    const h = harness();

    await h.run("2026-12-15");

    expect(h.sent[0]!.alerts[0]).toMatchObject({ kind: "entered_top10" });
  });
});
