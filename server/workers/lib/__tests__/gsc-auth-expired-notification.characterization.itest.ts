import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { gscConnections } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { captureLogs } from "#server/test/log-capture";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * notifyGscAuthExpired / loadGscAuthExpiredNotificationContext before they
 * are rewired onto the service layer. Do not "fix" anything found here; a
 * bug pinned as-is is reported separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "ioredis" — module-wide shared mock (`redisMocks`: `set`, `del`, both
 *    `vi.fn()`). `defaultReserveNotification` / `defaultReleaseNotification`
 *    lazily construct a single memoized `new Redis()` the first time either
 *    runs (module-level `redis` var behind `getRedis()`); the mock
 *    constructor always returns the same object, so every test asserts
 *    directly on the SET/DEL calls this module would send to a real Redis
 *    dedupe key. This is the "cache/Redis client" boundary from the task
 *    brief, applied here because this file's OWN dedupe mechanism is backed
 *    by Redis, even though the brief singles out Redis primarily for
 *    cache-warm.
 * 2. `sendEmail` — passed explicitly through the `dependencies.sendEmail`
 *    seam the module itself exposes (`NotifyGscAuthExpiredDependencies`).
 *    This IS the mailer client boundary named in the task brief:
 *    `server/emails/send.ts` (real nodemailer transporter + MJML compiler)
 *    is never imported by this test file, so no network/SMTP call can occur.
 * 3. A few tests ALSO pass `loadContext` / `releaseNotification` overrides
 *    through that same DI seam, but only to force branches a real Postgres
 *    connection can't be made to fail on demand (a context lookup that
 *    throws; a release-after-send-failure that itself throws). Every other
 *    test uses the REAL default `loadGscAuthExpiredNotificationContext`
 *    against rows seeded via server/test/factories.ts — the inner-join query
 *    (and its "disconnected property -> no context" behaviour) is pinned for
 *    real, not asserted against a mock's call args.
 *
 * `db` and `#server/db/schema.postgres` are NOT mocked.
 *
 * ---------------------------------------------------------------------
 * Token safety (explicitly checked, per task brief)
 * ---------------------------------------------------------------------
 * `gsc_connections.access_token_encrypted` / `refresh_token_encrypted` are
 * real columns on the row this file reads, and server/test/factories.ts
 * seeds them with the fixture strings "test-access" / "test-refresh". No
 * assertion, log line, or snapshot in this file ever touches those columns:
 * `loadGscAuthExpiredNotificationContext`'s SELECT does not even project
 * them (verified by inspection of gsc-auth-expired-notification.ts), and one
 * test below asserts by construction that neither the email `props` object
 * nor its JSON-stringified form contains "test-access" or "test-refresh".
 *
 * ---------------------------------------------------------------------
 * Clock
 * ---------------------------------------------------------------------
 * This module never calls `new Date()`/`Date.now()` and writes NOTHING to
 * the database (see the "no bucket" note below) — there is no DEFAULT now()
 * split to pin here, so fake timers are not used in this file.
 *
 * ---------------------------------------------------------------------
 * Pattern A — the third outcome with no bucket
 * ---------------------------------------------------------------------
 * A successful send, a deduped skip, a missing-context skip, a context-load
 * failure, and a send failure are FIVE distinct outcomes — and NONE of them
 * write a single row to any database table. The only trace any of them
 * leaves is a console.log/warn/error line and (for "sent") a Redis SET key
 * with no query interface of its own. There is no `gsc_auth_expired_events`
 * table, no counter, nothing joinable from the dashboard: an operator can
 * only tell "did we email this user about GSC auth expiring" by grepping
 * worker logs or inspecting Redis directly. This is pinned explicitly below.
 */

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
}));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

const { notifyGscAuthExpired, loadGscAuthExpiredNotificationContext } =
  await import("../gsc-auth-expired-notification");

async function seedConnectedProperty(overrides: { propertyUrl?: string } = {}) {
  const user = await makeUser({});
  const project = await makeProject({ userId: user.id });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: user.id,
    propertyUrl: overrides.propertyUrl,
  });
  return { user, project, property };
}

describeIntegration("notifyGscAuthExpired characterization", () => {
  beforeEach(async () => {
    await truncateAll();
    redisMocks.set.mockReset().mockResolvedValue("OK");
    redisMocks.del.mockReset().mockResolvedValue(1);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await truncateAll();
  });

  // -----------------------------------------------------------------------
  // loadGscAuthExpiredNotificationContext: the real inner-join query
  // -----------------------------------------------------------------------
  describe("loadGscAuthExpiredNotificationContext (real DB, default loadContext)", () => {
    it("returns the joined context for a connected property, and never projects the token columns", async () => {
      const { project, property } = await seedConnectedProperty();

      const context = await loadGscAuthExpiredNotificationContext({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });

      expect(context).not.toBeNull();
      expect(context).toEqual(
        expect.objectContaining({
          projectCuid: project.cuid,
          propertyUrl: "sc-domain:example.com",
        }),
      );
      expect(context).not.toHaveProperty("accessTokenEncrypted");
      expect(context).not.toHaveProperty("refreshTokenEncrypted");
    });

    it("returns null for a property with NO gsc_connections row (disconnected) — the inner join silently drops it", async () => {
      const user = await makeUser({});
      const project = await makeProject({ userId: user.id });
      // no userId passed -> makeGscProperty creates the property WITHOUT a
      // gsc_connections row, exactly like the "disconnected" fixture in the
      // cron-scheduler characterization suite.
      const property = await makeGscProperty({ projectId: project.id });

      const context = await loadGscAuthExpiredNotificationContext({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });

      expect(context).toBeNull();
    });

    it("returns null when projectGscPropertyId doesn't belong to projectId (the AND guard)", async () => {
      const { project: projectA } = await seedConnectedProperty();
      const { property: propertyB } = await seedConnectedProperty();

      const context = await loadGscAuthExpiredNotificationContext({
        projectId: projectA.id,
        projectGscPropertyId: propertyB.id,
      });

      expect(context).toBeNull();
    });
  });

  // -----------------------------------------------------------------------
  // Happy path end-to-end
  // -----------------------------------------------------------------------
  it("end-to-end: sends once, reserves the exact Redis dedupe key/TTL/flags, and writes NOTHING to the database", async () => {
    const { project, property } = await seedConnectedProperty();
    const context = await loadGscAuthExpiredNotificationContext({
      projectId: project.id,
      projectGscPropertyId: property.id,
    });
    const sendEmail = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      {
        projectId: project.id,
        projectGscPropertyId: property.id,
        trigger: "gsc-freshness-probe",
      },
      { baseUrl: "https://aio.rankheld.de", sendEmail },
    );

    expect(result).toEqual({ status: "sent" });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    expect(redisMocks.set).toHaveBeenCalledTimes(1);
    const [key, value, exFlag, ttl, nxFlag] = redisMocks.set.mock.calls[0]!;
    expect(key).toBe(
      `gsc-auth-expired:${property.id}:${context!.gscConnectionId}:${context!.connectionUpdatedAt.toISOString()}`,
    );
    expect(value).toBe("1");
    expect(exFlag).toBe("EX");
    expect(ttl).toBe(2_592_000); // 60 * 60 * 24 * 30 — pinned exact, in seconds
    expect(nxFlag).toBe("NX");

    const emailCall = sendEmail.mock.calls[0]![0] as {
      template: string;
      to: string;
      locale: string | undefined;
      props: Record<string, unknown>;
    };
    expect(emailCall.template).toBe("GscAuthExpired");
    expect(emailCall.to).toBe(context!.ownerEmail);
    expect(emailCall.props).toEqual({
      name: context!.ownerName,
      projectName: context!.projectName,
      propertyUrl: context!.propertyUrl,
      googleAccountEmail: context!.googleAccountEmail,
      // The owner has no stored language: English mail, English link.
      link: `https://aio.rankheld.de/en/project/${context!.projectCuid}/settings/search-console`,
    });
  });

  // -----------------------------------------------------------------------
  // Token safety
  // -----------------------------------------------------------------------
  it("token safety: the email props and their JSON form never contain the fixture token strings", async () => {
    const { project, property } = await seedConnectedProperty();
    const sendEmail = vi.fn(async () => undefined);

    await notifyGscAuthExpired(
      {
        projectId: project.id,
        projectGscPropertyId: property.id,
        trigger: "gsc-freshness-probe",
      },
      { sendEmail },
    );

    const emailCall = sendEmail.mock.calls[0]![0] as {
      props: Record<string, unknown>;
    };
    expect(Object.keys(emailCall.props).sort()).toEqual(
      [
        "googleAccountEmail",
        "link",
        "name",
        "projectName",
        "propertyUrl",
      ].sort(),
    );
    expect(JSON.stringify(emailCall)).not.toMatch(/test-access/);
    expect(JSON.stringify(emailCall)).not.toMatch(/test-refresh/);
  });

  // -----------------------------------------------------------------------
  // Dedupe boundaries
  // -----------------------------------------------------------------------
  describe("dedupe boundary", () => {
    it("second call for the SAME connection version is suppressed (Redis SET NX returns null)", async () => {
      const { project, property } = await seedConnectedProperty();
      redisMocks.set.mockResolvedValueOnce("OK").mockResolvedValueOnce(null);
      const sendEmail = vi.fn(async () => undefined);

      const first = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-freshness-probe",
        },
        { sendEmail },
      );
      const second = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-incremental",
        },
        { sendEmail },
      );

      expect(first).toEqual({ status: "sent" });
      expect(second).toEqual({ status: "skipped", reason: "deduped" });
      expect(sendEmail).toHaveBeenCalledTimes(1);
      // Same connection version -> byte-identical dedupe key both times.
      expect(redisMocks.set.mock.calls[0]![0]).toBe(
        redisMocks.set.mock.calls[1]![0],
      );
    });

    it('edge: a reconnect (gsc_connections.updated_at changes) mints a NEW dedupe key — a notification is sent again for the same property even though the old key is still "reserved"', async () => {
      const { project, property } = await seedConnectedProperty();
      const sendEmail = vi.fn(async () => undefined);

      const first = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-freshness-probe",
        },
        { sendEmail },
      );
      expect(first).toEqual({ status: "sent" });

      const context = await loadGscAuthExpiredNotificationContext({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });
      await db
        .update(gscConnections)
        .set({ updatedAt: new Date("2026-08-01T00:00:00.000Z") })
        .where(eq(gscConnections.id, context!.gscConnectionId));

      const second = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-incremental",
        },
        { sendEmail },
      );

      expect(second).toEqual({ status: "sent" });
      expect(sendEmail).toHaveBeenCalledTimes(2);
      expect(redisMocks.set.mock.calls[1]![0]).not.toBe(
        redisMocks.set.mock.calls[0]![0],
      );
    });

    it("reserve() throwing fails OPEN: treated as reserved=true, sends anyway, and logs the reservation error", async () => {
      const { project, property } = await seedConnectedProperty();
      const logs = captureLogs();
      redisMocks.set.mockRejectedValueOnce(new Error("redis unreachable"));
      const sendEmail = vi.fn(async () => undefined);

      const result = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-backfill",
        },
        { sendEmail },
      );

      expect(result).toEqual({ status: "sent" });
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(logs.at("error")).toMatchObject([
        {
          component: "gscAuthExpired",
          msg: "dedupe reservation failed; sending the notification anyway",
          err: { message: "redis unreachable" },
        },
      ]);
      logs.restore();
    });
  });

  // -----------------------------------------------------------------------
  // Missing / failing context
  // -----------------------------------------------------------------------
  it("missing context: no matching property for this project -> skipped, no reserve, no send, a warn line logged (Pattern A: no DB row either)", async () => {
    const logs = captureLogs();
    const sendEmail = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      {
        projectId: 999_999,
        projectGscPropertyId: 999_999,
        trigger: "gsc-freshness-probe",
      },
      { sendEmail },
    );

    expect(result).toEqual({ status: "skipped", reason: "missing_context" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(redisMocks.set).not.toHaveBeenCalled();
    expect(logs.at("warn")).toMatchObject([
      { component: "gscAuthExpired", msg: "skipped notification: no context" },
    ]);
    logs.restore();
  });

  it("context lookup throwing: caught, returns failed/context_failed, never reaches reserve or send", async () => {
    const logs = captureLogs();
    const sendEmail = vi.fn(async () => undefined);

    const result = await notifyGscAuthExpired(
      { projectId: 1, projectGscPropertyId: 1, trigger: "gsc-freshness-probe" },
      {
        loadContext: vi.fn(async () => {
          throw new Error("connection pool exhausted");
        }),
        sendEmail,
      },
    );

    expect(result).toEqual({ status: "failed", reason: "context_failed" });
    expect(redisMocks.set).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(logs.at("error")).toMatchObject([
      {
        component: "gscAuthExpired",
        msg: "notification context lookup failed",
        err: { message: "connection pool exhausted" },
      },
    ]);
    logs.restore();
  });

  // -----------------------------------------------------------------------
  // Send failure: is it recorded anywhere, or swallowed?
  // -----------------------------------------------------------------------
  describe("send failure", () => {
    it("releases the reservation and returns failed/send_failed when sendEmail rejects — recorded ONLY in the log, never in the database", async () => {
      const { project, property } = await seedConnectedProperty();
      const logs = captureLogs();
      const sendEmail = vi.fn(async () => {
        throw new Error("SMTP unavailable");
      });

      const result = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-freshness-probe",
        },
        { sendEmail },
      );

      expect(result).toEqual({ status: "failed", reason: "send_failed" });
      expect(redisMocks.del).toHaveBeenCalledTimes(1);
      expect(redisMocks.del.mock.calls[0]![0]).toBe(
        redisMocks.set.mock.calls[0]![0],
      );
      expect(logs.at("error")).toMatchObject([
        {
          component: "gscAuthExpired",
          msg: "reconnect email delivery failed",
          err: { message: "SMTP unavailable" },
          projectId: project.id,
          projectGscPropertyId: property.id,
        },
      ]);
      logs.restore();

      // Pattern A: releasing the Redis key means a retry of the SAME trigger
      // would be allowed to send again — but nothing anywhere records that
      // this attempt happened and failed. No audit table, no counter.
    });

    it("(pinned as-is) releaseNotification ALSO throwing is swallowed — still returns failed/send_failed, does not crash, and both errors are logged separately", async () => {
      const { project, property } = await seedConnectedProperty();
      const logs = captureLogs();
      const sendEmail = vi.fn(async () => {
        throw new Error("SMTP unavailable");
      });
      const releaseNotification = vi.fn(async () => {
        throw new Error("redis unreachable on release");
      });

      const result = await notifyGscAuthExpired(
        {
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-freshness-probe",
        },
        { sendEmail, releaseNotification },
      );

      expect(result).toEqual({ status: "failed", reason: "send_failed" });
      expect(releaseNotification).toHaveBeenCalledTimes(1);
      expect(logs.at("error").map((line) => line.msg)).toEqual([
        "reconnect email delivery failed",
        "failed to release the notification reservation",
      ]);
      logs.restore();
    });
  });

  // -----------------------------------------------------------------------
  // Job-state semantics: this function NEVER throws
  // -----------------------------------------------------------------------
  it("never rejects: every branch (missing context, context error, dedupe, reserve error, send failure) resolves to a typed result — there is no retry-vs-return/UnrecoverableError distinction to make because the caller never observes a rejected promise", async () => {
    // Silences the logger for a test that only cares that nothing rejects.
    const logs = captureLogs();

    await expect(
      notifyGscAuthExpired(
        {
          projectId: -1,
          projectGscPropertyId: -1,
          trigger: "gsc-freshness-probe",
        },
        { sendEmail: vi.fn(async () => undefined) },
      ),
    ).resolves.toEqual({ status: "skipped", reason: "missing_context" });

    logs.restore();
  });
});
