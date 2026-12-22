import { beforeEach, describe, expect, it, vi } from "vitest";

import { notifyGscAuthExpired } from "../gsc-auth-expired-notification";

/**
 * Spec 1.4. Google refusing a refresh token is the only condition that
 * genuinely requires a user to reconnect, and it was detected, dead-lettered
 * and emailed about — but never persisted. So the settings page had no idea,
 * and a user who missed one email saw a sync that had silently stopped with
 * nothing on screen to say why.
 *
 * `gsc_connections.reauth_required_at` is that state. What these tests pin is
 * *when* it is written, because the ordering is the whole point: the email is
 * deduped to once a month, and if the mark were written alongside the send it
 * would inherit that dedupe and the UI would go stale for thirty days.
 */
const context = {
  projectCuid: "proj-1",
  projectName: "Project One",
  propertyUrl: "sc-domain:example.com",
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  ownerLocale: "de" as const,
  gscConnectionId: 7,
  connectionVersion: new Date("2026-07-01T00:00:00.000Z"),
};

describe("notifyGscAuthExpired — persisting the reconnect state", () => {
  const markReauthRequired = vi.fn(async () => undefined);
  const sendEmail = vi.fn(async () => undefined);
  const loadContext = vi.fn(async () => context);

  const deps = () => ({
    loadContext,
    markReauthRequired,
    sendEmail: sendEmail as never,
    reserveNotification: vi.fn(async () => true),
    releaseNotification: vi.fn(async () => undefined),
    baseUrl: "https://app.example.com",
  });

  beforeEach(() => {
    vi.clearAllMocks();
    loadContext.mockResolvedValue(context);
  });

  it("marks the connection when it emails", async () => {
    await notifyGscAuthExpired(
      { projectId: 1, projectGscPropertyId: 2, trigger: "gsc-incremental" },
      deps(),
    );

    expect(markReauthRequired).toHaveBeenCalledWith({
      projectId: 1,
      projectGscPropertyId: 2,
    });
  });

  it("marks the connection even when the email is deduped away", async () => {
    // The dedupe window is 30 days. If the mark rode along with the send, a
    // second failure inside that window would leave the settings page silent
    // for a month — which is the exact gap this column exists to close.
    const dependencies = {
      ...deps(),
      reserveNotification: vi.fn(async () => false),
    };

    const result = await notifyGscAuthExpired(
      { projectId: 1, projectGscPropertyId: 2, trigger: "gsc-backfill" },
      dependencies,
    );

    expect(result).toEqual({ status: "skipped", reason: "deduped" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(markReauthRequired).toHaveBeenCalledTimes(1);
  });

  it("marks the connection even when the email fails to send", async () => {
    sendEmail.mockRejectedValueOnce(new Error("SMTP unavailable"));

    await notifyGscAuthExpired(
      { projectId: 1, projectGscPropertyId: 2, trigger: "gsc-freshness-probe" },
      deps(),
    );

    expect(markReauthRequired).toHaveBeenCalledTimes(1);
  });

  it("still notifies when the mark itself fails", async () => {
    // Best-effort in the other direction too: a write failure here must not
    // cost the user the email, which is still the only push signal.
    markReauthRequired.mockRejectedValueOnce(new Error("database unavailable"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const result = await notifyGscAuthExpired(
      { projectId: 1, projectGscPropertyId: 2, trigger: "gsc-incremental" },
      deps(),
    );

    expect(result).toEqual({ status: "sent" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });
});
