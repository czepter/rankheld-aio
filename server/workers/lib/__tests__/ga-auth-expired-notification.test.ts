import { describe, expect, it, vi } from "vitest";

import {
  GA_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
  gaNotificationKey,
  notifyGaAuthExpired,
  tokenNotificationKey,
} from "../ga-auth-expired-notification";

vi.mock("#server/repositories/ga-connection.repo", () => ({}));
vi.mock("#server/repositories/analytics-source.repo", () => ({}));
vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { componentLogger: () => log };
});
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));
vi.mock("#server/services/analytics/connect-access", () => ({}));
const teams = vi.hoisted(() => ({ enabled: true }));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => teams.enabled,
}));

const context = {
  projectCuid: "p1",
  projectName: "Example",
  propertyName: "Example GA4",
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  ownerMayConnect: true,
  ownerName: "Owner",
  ownerLocale: "de" as const,
  sourceName: "Google Analytics",
  gaConnectionId: 7,
  tokenConnectionId: null,
  accountLabel: "g@example.com",
};

function makeDeps() {
  const reserved = new Set<string>();
  return {
    reserved,
    markReauthRequired: vi.fn().mockResolvedValue(undefined),
    loadContext: vi.fn().mockResolvedValue(context),
    reserveNotification: vi.fn(async (key: string) => {
      if (reserved.has(key)) return false;
      reserved.add(key);
      return true;
    }),
    releaseNotification: vi.fn(async (key: string) => {
      reserved.delete(key);
    }),
    sendEmail: vi.fn().mockResolvedValue(undefined),
    baseUrl: "https://app.example",
  };
}

const args = {
  projectId: 1,
  analyticsSourceId: 2,
  trigger: "ga-incremental" as const,
};

describe("notifyGaAuthExpired", () => {
  it("sends one mail per connection within the dedupe window", async () => {
    const deps = makeDeps();
    expect(await notifyGaAuthExpired(args, deps)).toEqual({ status: "sent" });
    expect(await notifyGaAuthExpired(args, deps)).toEqual({
      status: "skipped",
      reason: "deduped",
    });
    expect(deps.sendEmail).toHaveBeenCalledTimes(1);
    expect(deps.reserveNotification).toHaveBeenCalledWith(
      gaNotificationKey(7),
      GA_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
    );
    expect(GA_AUTH_EXPIRED_DEDUPE_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
  });

  it("marks but neither mails nor reserves for an owner who may not connect", async () => {
    const deps = makeDeps();
    deps.loadContext.mockResolvedValue({ ...context, ownerMayConnect: false });

    expect(await notifyGaAuthExpired(args, deps)).toEqual({
      status: "skipped",
      reason: "connect_disabled",
    });
    expect(deps.markReauthRequired).toHaveBeenCalled();
    expect(deps.reserveNotification).not.toHaveBeenCalled();
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it("still marks the connection when the mail is deduped", async () => {
    const deps = makeDeps();
    await notifyGaAuthExpired(args, deps);
    await notifyGaAuthExpired(args, deps);
    expect(deps.markReauthRequired).toHaveBeenCalledTimes(2);
  });

  it("links to the integrations settings and uses the GaAuthExpired template", async () => {
    const deps = makeDeps();
    await notifyGaAuthExpired(args, deps);
    const call = deps.sendEmail.mock.calls[0]![0];
    expect(call.template).toBe("GaAuthExpired");
    expect(call.props.link).toBe(
      "https://app.example/project/p1/settings/analytics",
    );
  });

  it("words the mail for Google as before", async () => {
    const deps = makeDeps();
    await notifyGaAuthExpired(args, deps);
    expect(deps.sendEmail.mock.calls[0]![0].subject).toBe(
      "Google Analytics Verbindung erneuern",
    );
  });

  it("words the mail for a token source and dedupes per token connection", async () => {
    const deps = makeDeps();
    deps.loadContext.mockResolvedValue({
      ...context,
      sourceName: "Matomo",
      gaConnectionId: null,
      tokenConnectionId: 7,
      accountLabel: "stats.example.test",
    });
    await notifyGaAuthExpired(args, deps);
    const call = deps.sendEmail.mock.calls[0]![0];
    expect(call.subject).toBe("Matomo Verbindung erneuern");
    expect(call.props).toMatchObject({
      sourceName: "Matomo",
      accountLabel: "stats.example.test",
      tokenBased: true,
    });
    // Not the Google key: connection 7 of each table is its own.
    expect(deps.reserveNotification).toHaveBeenCalledWith(
      tokenNotificationKey(7),
      GA_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
    );
  });

  it("releases the reservation when sending fails, so a retry can send", async () => {
    const deps = makeDeps();
    deps.sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    expect(await notifyGaAuthExpired(args, deps)).toEqual({
      status: "failed",
      reason: "send_failed",
    });
    expect(await notifyGaAuthExpired(args, deps)).toEqual({ status: "sent" });
  });

  it("skips without a context", async () => {
    const deps = makeDeps();
    deps.loadContext.mockResolvedValue(null);
    expect(await notifyGaAuthExpired(args, deps)).toEqual({
      status: "skipped",
      reason: "missing_context",
    });
  });

  describe("with the owner's mail switch off", () => {
    it("sends nothing and holds no dedupe key, but still marks the connection", async () => {
      teams.enabled = true;
      const deps = makeDeps();
      deps.loadContext.mockResolvedValue({ ...context, mailsEnabled: false });
      expect(await notifyGaAuthExpired(args, deps)).toEqual({
        status: "skipped",
        reason: "mails_off",
      });
      expect(deps.sendEmail).not.toHaveBeenCalled();
      expect(deps.reserveNotification).not.toHaveBeenCalled();
      expect(deps.markReauthRequired).toHaveBeenCalledTimes(1);
    });

    it("sends again while teams are off", async () => {
      teams.enabled = false;
      const deps = makeDeps();
      deps.loadContext.mockResolvedValue({ ...context, mailsEnabled: false });
      expect(await notifyGaAuthExpired(args, deps)).toEqual({ status: "sent" });
      teams.enabled = true;
    });
  });
});
