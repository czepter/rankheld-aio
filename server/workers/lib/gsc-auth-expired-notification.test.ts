import { describe, expect, it, vi } from "vitest";

import { notifyGscAuthExpired } from "./gsc-auth-expired-notification";

const teams = vi.hoisted(() => ({ enabled: true }));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => teams.enabled,
}));

const context = {
  projectCuid: "proj_123",
  projectName: "50mm freunde",
  propertyUrl: "sc-domain:50mm-freunde.de",
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  ownerName: "Christian",
  ownerLocale: "de" as const,
  gscConnectionId: 7,
  googleAccountEmail: "christian@50mm-freunde.de",
  connectionUpdatedAt: new Date("2026-06-20T06:08:48.489Z"),
};

describe("notifyGscAuthExpired", () => {
  it("sends one reconnect email to the project owner", async () => {
    const sendEmail = vi.fn(async () => undefined);
    const reserveNotification = vi.fn(async () => true);
    const markReauthRequired = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      {
        projectId: 4,
        projectGscPropertyId: 1,
        trigger: "gsc-freshness-probe",
      },
      {
        baseUrl: "https://aio.rankheld.de",
        loadContext: vi.fn(async () => context),
        reserveNotification,
        markReauthRequired,
        sendEmail,
      },
    );

    expect(result).toEqual({ status: "sent" });
    expect(reserveNotification).toHaveBeenCalledWith(
      "gsc-auth-expired:1:7:2026-06-20T06:08:48.489Z",
      60 * 60 * 24 * 30,
    );
    expect(sendEmail).toHaveBeenCalledWith({
      template: "GscAuthExpired",
      to: "owner@example.com",
      locale: "de",
      props: {
        name: "Christian",
        projectName: "50mm freunde",
        propertyUrl: "sc-domain:50mm-freunde.de",
        googleAccountEmail: "christian@50mm-freunde.de",
        link: "https://aio.rankheld.de/project/proj_123/settings/search-console",
      },
    });
  });

  it("does not send duplicate emails for the same expired connection version", async () => {
    const sendEmail = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      {
        projectId: 4,
        projectGscPropertyId: 1,
        trigger: "gsc-incremental",
      },
      {
        loadContext: vi.fn(async () => context),
        reserveNotification: vi.fn(async () => false),
        markReauthRequired: vi.fn(async () => undefined),
        sendEmail,
      },
    );

    expect(result).toEqual({ status: "skipped", reason: "deduped" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("skips when the project/property context no longer exists", async () => {
    const reserveNotification = vi.fn(async () => true);
    const sendEmail = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      {
        projectId: 4,
        projectGscPropertyId: 1,
        trigger: "gsc-backfill",
      },
      {
        loadContext: vi.fn(async () => null),
        reserveNotification,
        markReauthRequired: vi.fn(async () => undefined),
        sendEmail,
      },
    );

    expect(result).toEqual({ status: "skipped", reason: "missing_context" });
    expect(reserveNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("releases the notification reservation when email delivery fails", async () => {
    const releaseNotification = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      {
        projectId: 4,
        projectGscPropertyId: 1,
        trigger: "gsc-freshness-probe",
      },
      {
        loadContext: vi.fn(async () => context),
        reserveNotification: vi.fn(async () => true),
        releaseNotification,
        markReauthRequired: vi.fn(async () => undefined),
        sendEmail: vi.fn(async () => {
          throw new Error("SMTP unavailable");
        }),
      },
    );

    expect(result).toEqual({ status: "failed", reason: "send_failed" });
    expect(releaseNotification).toHaveBeenCalledWith(
      "gsc-auth-expired:1:7:2026-06-20T06:08:48.489Z",
    );
  });

  it("does not throw when loading notification context fails", async () => {
    const sendEmail = vi.fn(async () => undefined);
    const reserveNotification = vi.fn(async () => true);

    const result = await notifyGscAuthExpired(
      {
        projectId: 4,
        projectGscPropertyId: 1,
        trigger: "gsc-freshness-probe",
      },
      {
        loadContext: vi.fn(async () => {
          throw new Error("database unavailable");
        }),
        reserveNotification,
        markReauthRequired: vi.fn(async () => undefined),
        sendEmail,
      },
    );

    expect(result).toEqual({ status: "failed", reason: "context_failed" });
    expect(reserveNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  describe("with the owner's mail switch off", () => {
    const args = {
      projectId: 4,
      projectGscPropertyId: 1,
      trigger: "gsc-freshness-probe" as const,
    };
    const muted = { ...context, mailsEnabled: false };

    it("sends nothing and holds no dedupe key, but still marks the connection", async () => {
      teams.enabled = true;
      const sendEmail = vi.fn(async () => undefined);
      const reserveNotification = vi.fn(async () => true);
      const markReauthRequired = vi.fn(async () => undefined);

      const result = await notifyGscAuthExpired(args, {
        baseUrl: "https://aio.rankheld.de",
        loadContext: vi.fn(async () => muted),
        reserveNotification,
        markReauthRequired,
        sendEmail,
      });

      expect(result).toEqual({ status: "skipped", reason: "mails_off" });
      expect(sendEmail).not.toHaveBeenCalled();
      expect(reserveNotification).not.toHaveBeenCalled();
      expect(markReauthRequired).toHaveBeenCalledTimes(1);
    });

    it("sends again while teams are off", async () => {
      teams.enabled = false;
      const sendEmail = vi.fn(async () => undefined);
      const result = await notifyGscAuthExpired(args, {
        baseUrl: "https://aio.rankheld.de",
        loadContext: vi.fn(async () => muted),
        reserveNotification: vi.fn(async () => true),
        markReauthRequired: vi.fn(async () => undefined),
        sendEmail,
      });
      expect(result).toEqual({ status: "sent" });
      teams.enabled = true;
    });
  });
});
