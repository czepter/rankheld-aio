import { describe, expect, it, vi } from "vitest";

import {
  BING_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
  bingNotificationKey,
  notifyBingAuthExpired,
} from "../bing-auth-expired-notification";

vi.mock("#server/repositories/bing-connection.repo", () => ({}));
vi.mock("#server/repositories/bing-site.repo", () => ({}));
vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { componentLogger: () => log };
});
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));
const teams = vi.hoisted(() => ({ enabled: true }));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => teams.enabled,
}));

const context = {
  projectCuid: "p1",
  projectName: "Example",
  siteUrl: "https://example.com/",
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  ownerName: "Owner",
  ownerLocale: "de" as const,
  bingConnectionId: 7,
  accountEmail: "b@example.com",
  connectionUpdatedAt: new Date("2026-12-01T10:00:00.000Z"),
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
    baseUrl: "https://app.example/",
  };
}

const args = { projectId: 1, siteId: 2, trigger: "scheduled" as const };

describe("notifyBingAuthExpired", () => {
  it("sends one mail per connection state within the dedupe window", async () => {
    const deps = makeDeps();
    expect(await notifyBingAuthExpired(args, deps)).toEqual({ status: "sent" });
    expect(await notifyBingAuthExpired(args, deps)).toEqual({
      status: "skipped",
      reason: "deduped",
    });
    expect(deps.sendEmail).toHaveBeenCalledTimes(1);
    expect(deps.reserveNotification).toHaveBeenCalledWith(
      bingNotificationKey({
        siteId: 2,
        bingConnectionId: 7,
        connectionUpdatedAt: context.connectionUpdatedAt,
      }),
      BING_AUTH_EXPIRED_DEDUPE_TTL_SECONDS,
    );
    expect(BING_AUTH_EXPIRED_DEDUPE_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
  });

  it("mails again after a reconnect that expires later", async () => {
    const deps = makeDeps();
    await notifyBingAuthExpired(args, deps);
    deps.loadContext.mockResolvedValue({
      ...context,
      connectionUpdatedAt: new Date("2026-12-20T10:00:00.000Z"),
    });
    expect(await notifyBingAuthExpired(args, deps)).toEqual({ status: "sent" });
    expect(deps.sendEmail).toHaveBeenCalledTimes(2);
  });

  it("marks the connection first, and again when the mail is deduped", async () => {
    const deps = makeDeps();
    await notifyBingAuthExpired(args, deps);
    await notifyBingAuthExpired(args, deps);
    expect(deps.markReauthRequired).toHaveBeenCalledTimes(2);
    expect(deps.markReauthRequired).toHaveBeenCalledWith({
      projectId: 1,
      siteId: 2,
    });
  });

  it("links to the Search Performance settings and uses the BingAuthExpired template", async () => {
    const deps = makeDeps();
    await notifyBingAuthExpired(args, deps);
    const call = deps.sendEmail.mock.calls[0]![0];
    expect(call.template).toBe("BingAuthExpired");
    expect(call.subject).toBe("Bing Verbindung erneuern");
    expect(call.props).toMatchObject({
      siteUrl: "https://example.com/",
      accountEmail: "b@example.com",
      link: "https://app.example/project/p1/settings/search-console?source=bing",
    });
  });

  it("still marks the connection when the mark itself fails", async () => {
    const deps = makeDeps();
    deps.markReauthRequired.mockRejectedValue(new Error("db down"));
    expect(await notifyBingAuthExpired(args, deps)).toEqual({ status: "sent" });
  });

  it("skips without a context and fails when the lookup throws", async () => {
    const deps = makeDeps();
    deps.loadContext.mockResolvedValueOnce(null);
    expect(await notifyBingAuthExpired(args, deps)).toEqual({
      status: "skipped",
      reason: "missing_context",
    });
    deps.loadContext.mockRejectedValueOnce(new Error("boom"));
    expect(await notifyBingAuthExpired(args, deps)).toEqual({
      status: "failed",
      reason: "context_failed",
    });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it("releases the reservation when the mail cannot be sent", async () => {
    const deps = makeDeps();
    deps.sendEmail.mockRejectedValueOnce(new Error("smtp"));
    expect(await notifyBingAuthExpired(args, deps)).toEqual({
      status: "failed",
      reason: "send_failed",
    });
    expect(deps.reserved.size).toBe(0);
    expect(await notifyBingAuthExpired(args, deps)).toEqual({ status: "sent" });
  });

  it("sends anyway when the dedupe store is down", async () => {
    const deps = makeDeps();
    deps.reserveNotification.mockRejectedValueOnce(new Error("redis"));
    expect(await notifyBingAuthExpired(args, deps)).toEqual({ status: "sent" });
  });

  describe("with the owner's mail switch off", () => {
    it("sends nothing and holds no dedupe key, but still marks the connection", async () => {
      teams.enabled = true;
      const deps = makeDeps();
      deps.loadContext.mockResolvedValue({ ...context, mailsEnabled: false });
      expect(await notifyBingAuthExpired(args, deps)).toEqual({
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
      expect(await notifyBingAuthExpired(args, deps)).toEqual({
        status: "sent",
      });
      teams.enabled = true;
    });
  });
});
