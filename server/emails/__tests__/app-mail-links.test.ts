import mjml2html from "mjml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { auditCritical } from "#server/emails/templates/auditCritical";
import { auditWorsened } from "#server/emails/templates/auditWorsened";
import { bingAuthExpired } from "#server/emails/templates/bingAuthExpired";
import { domainAlert } from "#server/emails/templates/domainAlert";
import { gaAuthExpired } from "#server/emails/templates/gaAuthExpired";
import { gscAuthExpired } from "#server/emails/templates/gscAuthExpired";
import { projectInvitation } from "#server/emails/templates/projectInvitation";
import { rankingAlert } from "#server/emails/templates/rankingAlert";
import { spendLimit } from "#server/emails/templates/spendLimit";
import { teamInvitation } from "#server/emails/templates/teamInvitation";
import { mailAuditChanges } from "#server/services/audit/notify";
import { mailDomainAlerts } from "#server/services/domain-metrics/notify";
import { runRankingAlertsForProject } from "#server/services/notifications/ranking-alerts";
import { notifyThresholds } from "#server/services/spend/notify";
import { createInvitation } from "#server/services/teams/invitations";
import { createTeamInvitation } from "#server/services/teams/team-invitations";
import { notifyBingAuthExpired } from "#server/workers/lib/bing-auth-expired-notification";
import { notifyGaAuthExpired } from "#server/workers/lib/ga-auth-expired-notification";
import { notifyGscAuthExpired } from "#server/workers/lib/gsc-auth-expired-notification";

// RANKH-151: every link of a mail opens the app in the language the mail is
// sent in, German without a prefix and English under `/en`. Each mail is built
// by its sender and rendered by its template, and every href in the HTML is
// compared with the expected list, so a link added without the prefix fails
// here. The weekly report has the same test in ranking-summary-mail-links.

type Locale = "de" | "en";
type Sent = {
  template: keyof typeof templates;
  to: string;
  locale?: Locale;
  props: Record<string, unknown>;
};

const templates = {
  RankingAlert: rankingAlert,
  AuditWorsened: auditWorsened,
  AuditCritical: auditCritical,
  DomainAlert: domainAlert,
  GscAuthExpired: gscAuthExpired,
  BingAuthExpired: bingAuthExpired,
  GaAuthExpired: gaAuthExpired,
  SpendLimit: spendLimit,
  ProjectInvitation: projectInvitation,
  TeamInvitation: teamInvitation,
};

const state = vi.hoisted(() => ({
  ownerLocale: "de" as "de" | "en" | null,
  worsened: [] as { checkId: string; state: "red" | "yellow" }[],
  admins: [] as { email: string; locale: "de" | "en" | null }[],
  send: vi.fn(async (_mail: unknown) => {}),
}));

vi.mock("#server/emails/send", () => ({ sendEmail: state.send }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => true,
  assertTeamsEnabled: async () => {},
}));

// Ranking alert. The candidates are injected; the loader's module is replaced
// so that nothing opens a database.
vi.mock("#server/services/notifications/alert-candidates", () => ({
  loadAlertCandidates: async () => [],
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({}));
vi.mock("#server/services/notifications/alert-rules", async (original) => ({
  ...(await original<object>()),
  detectProjectAlerts: () => [
    {
      kind: "drop",
      keyword: "laufschuhe",
      previousPosition: 4,
      position: 17,
      searchVolume: 1000,
      measuredOn: "2026-12-20",
    },
  ],
}));

// Expired sign-ins: context and mark are injected, their modules are replaced.
vi.mock("#server/services/gsc/auth-expired-notification", () => ({}));
vi.mock("#server/services/bing/auth-expired-notification", () => ({}));
vi.mock("#server/services/analytics/auth-expired-notification", () => ({}));

// Audit
const notificationContext = () => ({
  projectName: "meinshop.de",
  projectCuid: "proj_1",
  ownerEmail: "owner@example.com",
  ownerLocale: state.ownerLocale,
  mailsEnabled: true,
  notifyOnWorsening: true,
  notifyOnNewCritical: true,
});
vi.mock("#server/repositories/audit-schedule.repo", () => ({
  findNotificationContext: async () => notificationContext(),
}));
vi.mock("#server/repositories/audit-finding.repo", () => ({
  countByCheck: async () => [
    { checkId: "missing-title", severity: "critical", isNew: true, total: 2 },
  ],
}));
vi.mock("#server/services/audit/states", () => ({
  worsenedInRun: async () => state.worsened,
}));

// Domain alert
vi.mock("#server/repositories/domain-watch.repo", () => ({
  findNotificationContext: async () => notificationContext(),
}));

// Spend limit
vi.mock("#server/services/spend/limits", () => ({
  loadSpendSettings: async () => ({
    projectMonthlyDefaultUsd: null,
    instanceDailyUsd: 10,
    instanceMonthlyUsd: null,
  }),
  spendPeriods: () => ({ day: "2026-12-21", monthStart: "2026-12-01" }),
  resolveProjectLimits: async () => new Map(),
  loadCommitted: async () => ({
    projectMonth: new Map(),
    instanceDay: 10,
    instanceMonth: 10,
  }),
}));
vi.mock("#server/services/notifications/dedupe", () => ({
  reserveNotification: async () => true,
  releaseNotification: async () => {},
}));
vi.mock("#server/repositories/project.repo", () => ({
  listIdentityByIds: async () => [],
}));

// Invitations
vi.mock("#server/repositories/user.repo", () => ({
  listAdminRecipients: async () => state.admins,
  findByEmail: async () => null,
  findById: async () => ({ name: "Owner", email: "owner@example.com" }),
}));
vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: async () => ({
    id: 1,
    userId: "u1",
    name: "meinshop.de",
  }),
  findProjectByIdAsSystem: async () => null,
}));
vi.mock("#server/services/teams/access", () => ({
  requireTeamAccess: async () => ({
    team: { id: 1, userId: "u1", name: "Studio" },
  }),
}));
const invitationRow = vi.hoisted(() => () => ({
  id: 1,
  cuid: "inv_1",
  email: "a@example.com",
  role: "viewer" as const,
  expiresAt: new Date("2027-01-01T00:00:00Z"),
  usedAt: null,
  revokedAt: null,
  createdAt: new Date("2026-12-21T00:00:00Z"),
}));
vi.mock("#server/repositories/project-invitation.repo", () => ({
  countCreatedSince: async () => 0,
  insertReplacingOpen: async () => invitationRow(),
}));
vi.mock("#server/repositories/project-member.repo", () => ({}));
vi.mock("#server/repositories/team-member.repo", () => ({}));
vi.mock("#server/repositories/team.repo", () => ({}));
vi.mock("#server/repositories/team-invitation.repo", () => ({
  countCreatedSince: async () => 0,
  insertReplacingOpen: async () => invitationRow(),
}));

const BASE = "https://aio.example.com";
const TOKEN_LINK = /\/invite\/([A-Za-z0-9_-]+)$/;

/** The account's stored language, the mail's language, the link prefix. */
const OWNERS = [
  ["de", "de", ""],
  ["en", "en", "/en"],
  // No stored language: the mail goes out in English, and so do its links.
  [null, "en", "/en"],
] as const;

async function rendered(mail: Sent) {
  const render = templates[mail.template] as (props: object) => string;
  // The default of sendEmail.
  const locale = mail.locale ?? "en";
  const { html, errors } = await mjml2html(render({ ...mail.props, locale }), {
    validationLevel: "strict",
  });
  expect(errors ?? []).toEqual([]);
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) =>
    m[1]!.replaceAll("&amp;", "&"),
  );
  return { locale, hrefs };
}

const sentMails = () => state.send.mock.calls.map((call) => call[0] as Sent);

async function onlyMail(template: Sent["template"]) {
  expect(sentMails().map((mail) => mail.template)).toEqual([template]);
  return rendered(sentMails()[0]!);
}

beforeEach(() => {
  state.send.mockClear();
  state.worsened = [];
  state.admins = [];
  // The trailing slash must not double up.
  vi.stubEnv("BETTER_AUTH_URL", `${BASE}/`);
});
afterEach(() => vi.unstubAllEnvs());

const run = {
  id: 1,
  projectId: 1,
  cuid: "run_1",
  trigger: "schedule",
  status: "completed",
  createdAt: new Date("2026-12-21T04:00:00Z"),
  summary: { comparison: {} },
} as never;

describe.each(OWNERS)(
  "account language %j: links in the %s mail start with %j",
  (ownerLocale, mailLocale, prefix) => {
    const project = `${BASE}${prefix}/project/proj_1`;

    beforeEach(() => {
      state.ownerLocale = ownerLocale;
    });

    async function expectLinks(template: Sent["template"], expected: string[]) {
      const { locale, hrefs } = await onlyMail(template);
      expect(locale).toBe(mailLocale);
      expect(hrefs).toEqual(expected);
    }

    const workerDeps = () => ({
      reserveNotification: async () => true,
      releaseNotification: async () => {},
      markReauthRequired: async () => {},
      sendEmail: state.send as never,
    });
    const owner = () => ({
      ownerEmail: "owner@example.com",
      ownerName: "Owner",
      ownerLocale,
      mailsEnabled: true,
      projectName: "meinshop.de",
      projectCuid: "proj_1",
      connectionUpdatedAt: new Date("2026-12-01T00:00:00Z"),
    });

    it("ranking alert", async () => {
      await runRankingAlertsForProject(
        {
          ...owner(),
          projectId: 1,
          rootUrl: "https://meinshop.de/",
          weeklyReportEnabled: true,
        },
        {
          loadCandidates: async () => [],
          advance: async () => {},
          reserve: async () => true,
          release: async () => {},
          send: state.send as never,
        },
      );
      await expectLinks("RankingAlert", [`${project}/serp-tracking`]);
    });

    it("audit worsened", async () => {
      state.worsened = [
        { checkId: "missing-title", state: "red" },
        { checkId: "duplicate-title", state: "yellow" },
      ];
      expect(await mailAuditChanges(run)).toBe(true);
      const issues = `${project}/onpage/audit/run_1?tab=issues`;
      await expectLinks("AuditWorsened", [
        `${issues}&check=missing-title`,
        `${issues}&check=duplicate-title`,
        issues,
      ]);
    });

    it("audit critical", async () => {
      expect(await mailAuditChanges(run)).toBe(true);
      const issues = `${project}/onpage/audit/run_1?tab=issues&severity=critical`;
      await expectLinks("AuditCritical", [
        `${issues}&check=missing-title`,
        issues,
      ]);
    });

    it("domain alert", async () => {
      await mailDomainAlerts(
        1,
        "meinshop.de",
        [{ kind: "traffic_drop", from: 100, to: 40 }],
        new Date("2026-12-21T04:00:00Z"),
      );
      await expectLinks("DomainAlert", [project]);
    });

    it("expired Search Console sign-in", async () => {
      await notifyGscAuthExpired(
        { projectId: 1, projectGscPropertyId: 1, trigger: "gsc-backfill" },
        {
          ...workerDeps(),
          loadContext: async () => ({
            ...owner(),
            gscConnectionId: 1,
            propertyUrl: "sc-domain:meinshop.de",
            googleAccountEmail: "g@example.com",
          }),
        },
      );
      const link = `${project}/settings/search-console`;
      await expectLinks("GscAuthExpired", [link]);
    });

    it("expired Bing sign-in", async () => {
      await notifyBingAuthExpired(
        { projectId: 1, siteId: 1, trigger: "scheduled" },
        {
          ...workerDeps(),
          loadContext: async () => ({
            ...owner(),
            bingConnectionId: 1,
            siteUrl: "https://meinshop.de/",
            accountEmail: "b@example.com",
          }),
        },
      );
      const link = `${project}/settings/search-console?source=bing`;
      await expectLinks("BingAuthExpired", [link]);
    });

    it("expired Analytics sign-in", async () => {
      await notifyGaAuthExpired(
        { projectId: 1, analyticsSourceId: 1, trigger: "ga-report" },
        {
          ...workerDeps(),
          loadContext: async () => ({
            ...owner(),
            ownerMayConnect: true,
            gaConnectionId: 1,
            tokenConnectionId: null,
            propertyName: "Shop",
            sourceName: "Google Analytics",
            accountLabel: "g@example.com",
          }),
        },
      );
      const link = `${project}/settings/analytics`;
      await expectLinks("GaAuthExpired", [link]);
    });

    it("spend limit, in the admin's language", async () => {
      state.admins = [{ email: "admin@example.com", locale: ownerLocale }];
      await notifyThresholds(null);
      await expectLinks("SpendLimit", [`${BASE}${prefix}/admin/settings`]);
    });
  },
);

describe("spend limit mail to several admins", () => {
  it("builds the link per recipient", async () => {
    state.admins = [
      { email: "de@example.com", locale: "de" },
      { email: "en@example.com", locale: "en" },
      { email: "de2@example.com", locale: "de" },
    ];
    await notifyThresholds(null);
    const links = await Promise.all(
      sentMails().map(async (mail) => [mail.to, (await rendered(mail)).hrefs]),
    );
    expect(links).toEqual([
      ["de@example.com", [`${BASE}/admin/settings`]],
      ["en@example.com", [`${BASE}/en/admin/settings`]],
      ["de2@example.com", [`${BASE}/admin/settings`]],
    ]);
  });
});

describe.each([
  [undefined, "de", ""],
  ["de", "de", ""],
  ["en", "en", "/en"],
] as const)(
  "invitation language %j: links in the %s mail start with %j",
  (locale, mailLocale, prefix) => {
    const input = { email: "a@example.com", role: "viewer" as const, locale };
    const deps = { baseUrl: `${BASE}/`, sendEmail: state.send as never };

    it.each([
      [
        "ProjectInvitation",
        () => createInvitation("u1", "proj_1", input, deps),
      ],
      [
        "TeamInvitation",
        () => createTeamInvitation("u1", "team_1", input, deps),
      ],
    ] as const)("%s", async (template, create) => {
      const created = await create();
      const mail = await onlyMail(template);
      expect(mail.locale).toBe(mailLocale);

      // The link handed to the inviter is the mailed one, token included.
      const token = TOKEN_LINK.exec(created.link)?.[1];
      expect(token?.length).toBeGreaterThanOrEqual(40);
      expect(created.link).toBe(`${BASE}${prefix}/invite/${token}`);
      expect(mail.hrefs).toEqual([created.link, created.link]);
    });
  },
);
