import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  bingConnections,
  bingUrlSubmissions,
  projectBingSites,
} from "#server/db/schema.postgres";
import type { ServiceError } from "#server/services/errors";
import { BingClientError } from "#server/services/bing/errors";
import {
  createFakeBingTransport,
  type FakeBingTransport,
} from "#server/test/bing-fake-transport";
import {
  makeBingConnection,
  makeBingSite,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { getUrlSubmissionQuota } from "../quota";
import type { BingSubmitDeps } from "../quota";
import {
  listBingSubmissions,
  previewBingSubmission,
  submitBingUrls,
} from "../submit";

const SITE_URL = "https://www.example.com/";
const NOW = new Date("2026-12-19T10:00:00.000Z");

async function reject(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

const urls = (count: number, host = "www.example.com", prefix = "p") =>
  Array.from({ length: count }, (_, i) => `https://${host}/${prefix}${i}`);

describeIntegration("Bing URL submission", () => {
  let userA: string;
  let userB: string;
  let A: { id: number; cuid: string };
  let B: { id: number; cuid: string };
  let siteId: number;
  let connectionId: number;
  let transport: FakeBingTransport;
  let deps: BingSubmitDeps;
  let clock: Date;

  beforeAll(() => {
    vi.stubEnv("BING_CLIENT_ID", "test-bing-client");
    vi.stubEnv("BING_CLIENT_SECRET", "test-bing-secret");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    clock = NOW;
    await withCleanDb(async () => {
      userA = (await makeUser({ id: "bing-submit-a" })).id;
      userB = (await makeUser({ id: "bing-submit-b" })).id;
      A = await makeProject({
        userId: userA,
        cuid: "bing-submit-project-a",
        rootUrl: "https://www.example.com",
      });
      B = await makeProject({
        userId: userB,
        cuid: "bing-submit-project-b",
        rootUrl: "https://other.example",
      });
      const connection = await makeBingConnection({ userId: userA });
      connectionId = connection.id;
      const site = await makeBingSite({
        projectId: A.id,
        bingConnectionId: connection.id,
        siteUrl: SITE_URL,
      });
      siteId = site.id;
    });
    transport = createFakeBingTransport({
      quota: { dailyQuota: 100, monthlyQuota: 1000 },
    });
    deps = { openTransport: async () => transport, now: () => clock };
  });

  const logRows = () =>
    db
      .select()
      .from(bingUrlSubmissions)
      .where(eq(bingUrlSubmissions.projectId, A.id))
      .orderBy(bingUrlSubmissions.id);

  it("reports the quota with nothing sent yet", async () => {
    const quota = await getUrlSubmissionQuota(userA, A.cuid, deps);
    expect(quota).toMatchObject({
      remaining: 100,
      monthlyRemaining: 1000,
      submittedToday: 0,
      resetsAt: "2026-12-20T00:00:00.000Z",
      canSubmit: true,
    });
  });

  it("previews without sending or logging", async () => {
    const preview = await previewBingSubmission(
      userA,
      A.cuid,
      {
        urls: [
          ...urls(2),
          "https://other.example/x",
          "https://www.example.com/p0",
        ],
      },
      deps,
    );
    expect(preview.accepted).toEqual([
      "https://www.example.com/p0",
      "https://www.example.com/p1",
    ]);
    expect(preview.skippedCount).toBe(2);
    expect(preview.skipped.map((s) => s.reason)).toEqual([
      "other_host",
      "duplicate",
    ]);
    expect(transport.submitted).toEqual([]);
    expect(await logRows()).toEqual([]);
  });

  it("sends the accepted URLs, skips other hosts, and writes one log row", async () => {
    const result = await submitBingUrls(
      userA,
      A.cuid,
      { urls: [...urls(3), "https://other.example/x"], source: "ui" },
      deps,
    );
    expect(result.sent).toBe(3);
    expect(result.skippedCount).toBe(1);
    expect(transport.submitted).toEqual([{ siteUrl: SITE_URL, urls: urls(3) }]);

    const rows = await logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectBingSiteId: siteId,
      source: "ui",
      urlCount: 3,
      skippedCount: 1,
      skipped: [{ url: "https://other.example/x", reason: "other_host" }],
      quotaBefore: 100,
      result: "sent",
      requestedBy: userA,
    });

    const [site] = await db
      .select()
      .from(projectBingSites)
      .where(eq(projectBingSites.id, siteId));
    expect(site?.canSubmit).toBe(true);
  });

  it("gates on the quota and logs the refusal", async () => {
    transport.data.quota = { dailyQuota: 2, monthlyQuota: null };
    const error = await reject(
      submitBingUrls(userA, A.cuid, { urls: urls(3), source: "ui" }, deps),
    );
    expect(error.statusCode).toBe(409);
    expect(error.message).toBe("bing_quota_exceeded");
    expect(error.data).toMatchObject({ remaining: 2, requested: 3 });
    expect(transport.submitted).toEqual([]);
    const rows = await logRows();
    expect(rows.map((r) => r.result)).toEqual(["quota_exceeded"]);
  });

  it("refuses a submission with nothing left after filtering", async () => {
    const error = await reject(
      submitBingUrls(
        userA,
        A.cuid,
        { urls: ["https://other.example/x"], source: "mcp" },
        deps,
      ),
    );
    expect(error.statusCode).toBe(422);
    expect(error.message).toBe("bing_no_valid_urls");
    expect((await logRows()).map((r) => r.result)).toEqual(["rejected"]);
  });

  it("sums the day from the log and treats a number that stays as the limit", async () => {
    // Bing keeps answering 100: the limit reading, so the log is subtracted.
    await submitBingUrls(userA, A.cuid, { urls: urls(30), source: "ui" }, deps);
    const quota = await getUrlSubmissionQuota(userA, A.cuid, deps);
    expect(quota).toMatchObject({
      submittedToday: 30,
      remaining: 70,
      limit: 100,
    });

    const error = await reject(
      submitBingUrls(
        userA,
        A.cuid,
        { urls: urls(71, "www.example.com", "q"), source: "ui" },
        deps,
      ),
    );
    expect(error.message).toBe("bing_quota_exceeded");
    expect(error.data).toMatchObject({ remaining: 70 });
  });

  it("trusts a number that drops as what is left", async () => {
    let remaining = 100;
    transport.getUrlSubmissionQuota = async () => ({
      dailyQuota: remaining,
      monthlyQuota: null,
    });
    const submit = transport.submitUrlBatch.bind(transport);
    transport.submitUrlBatch = async (site, list) => {
      await submit(site, list);
      remaining -= list.length;
    };
    await submitBingUrls(userA, A.cuid, { urls: urls(30), source: "ui" }, deps);
    const quota = await getUrlSubmissionQuota(userA, A.cuid, deps);
    expect(quota).toMatchObject({ submittedToday: 30, remaining: 70 });
    expect(quota.limit).toBeNull();
  });

  it("does not count yesterday against today", async () => {
    await submitBingUrls(userA, A.cuid, { urls: urls(5), source: "ui" }, deps);
    // The log rows carry the real database time, so "tomorrow" is relative
    // to the real clock, not a fixed date.
    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(0, 0, 1, 0);
    clock = tomorrow;
    const quota = await getUrlSubmissionQuota(userA, A.cuid, deps);
    expect(quota.submittedToday).toBe(0);
    expect(quota.remaining).toBe(100);
  });

  it("marks the site as unable to submit on a permission error and logs it", async () => {
    transport.failNext(
      "submitUrlBatch",
      new BingClientError("PERMISSION_ERROR", "SubmitUrlBatch"),
    );
    const error = await reject(
      submitBingUrls(userA, A.cuid, { urls: urls(1), source: "ui" }, deps),
    );
    expect(error.statusCode).toBe(403);
    const [site] = await db
      .select()
      .from(projectBingSites)
      .where(eq(projectBingSites.id, siteId));
    expect(site?.canSubmit).toBe(false);
    const rows = await logRows();
    expect(rows[0]).toMatchObject({
      result: "rejected",
      errorCode: "PERMISSION_ERROR",
    });
    expect((await getUrlSubmissionQuota(userA, A.cuid, deps)).canSubmit).toBe(
      false,
    );
  });

  it("flags the connection when Bing refuses the token", async () => {
    transport.failNext(
      "submitUrlBatch",
      new BingClientError("AUTH_ERROR", "SubmitUrlBatch"),
    );
    const error = await reject(
      submitBingUrls(userA, A.cuid, { urls: urls(1), source: "ui" }, deps),
    );
    expect(error.message).toBe("bing_reauth_required");
    const [connection] = await db
      .select()
      .from(bingConnections)
      .where(eq(bingConnections.id, connectionId));
    expect(connection?.reauthRequiredAt).not.toBeNull();

    const next = await reject(getUrlSubmissionQuota(userA, A.cuid, deps));
    expect(next.statusCode).toBe(409);
    expect(next.message).toBe("bing_reauth_required");
  });

  it("answers 409 when the project has no Bing site", async () => {
    const error = await reject(getUrlSubmissionQuota(userB, B.cuid, deps));
    expect(error.statusCode).toBe(409);
    expect(error.message).toBe("bing_not_connected");
  });

  it("keeps another user's project out of reach", async () => {
    for (const run of [
      () => getUrlSubmissionQuota(userB, A.cuid, deps),
      () => previewBingSubmission(userB, A.cuid, { urls: urls(1) }, deps),
      () =>
        submitBingUrls(userB, A.cuid, { urls: urls(1), source: "ui" }, deps),
      () => listBingSubmissions(userB, A.cuid, { limit: 20, offset: 0 }),
    ]) {
      expect((await reject(run())).statusCode).toBe(404);
    }
    expect(transport.submitted).toEqual([]);
  });

  it("lists the log newest first with a total", async () => {
    await submitBingUrls(userA, A.cuid, { urls: urls(1), source: "ui" }, deps);
    await submitBingUrls(
      userA,
      A.cuid,
      { urls: urls(2, "www.example.com", "z"), source: "mcp" },
      deps,
    );
    const page = await listBingSubmissions(userA, A.cuid, {
      limit: 1,
      offset: 0,
    });
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ source: "mcp", urlCount: 2 });
  });
});
