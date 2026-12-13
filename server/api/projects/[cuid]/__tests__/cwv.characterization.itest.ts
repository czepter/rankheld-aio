// This test freezes server/api/projects/[cuid]/cwv.get.ts's current response
// contract exactly as it behaves today, bugs included. Sub-project 5 moves
// this endpoint's queries onto the service layer; this snapshot is the gate
// that move must reproduce byte-for-byte.

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeCwvRun,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/projects/:cuid/cwv characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/cwv.get").default;

  // Fixtures are dated July 2026; the endpoints window on the wall clock, so
  // without a frozen Date the contract silently changes as real time passes.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-15T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/cwv.get")).default;
  });

  it("matches the committed response contract", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "cwv-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-cwv",
        rootUrl: "https://cwv.example.com",
      });

      const pageZeta = await makePage({
        projectId: project.id,
        url: "https://cwv.example.com/zeta",
      });
      const pageAlpha = await makePage({
        projectId: project.id,
        url: "https://cwv.example.com/alpha",
      });
      // Page with no cwv run at all — must not appear in the response.
      await makePage({
        projectId: project.id,
        url: "https://cwv.example.com/no-runs",
      });

      // Older run for pageZeta — must be shadowed by the newer one below
      // (the endpoint keeps only the first row per page after ordering
      // capturedAt desc).
      await makeCwvRun({
        pageId: pageZeta.id,
        projectId: project.id,
        capturedAt: new Date("2026-07-01T00:00:00.000Z"),
        lcp: 5,
        inp: 600,
        cls: 0.5,
      });
      await makeCwvRun({
        pageId: pageZeta.id,
        projectId: project.id,
        capturedAt: new Date("2026-07-10T00:00:00.000Z"),
        lcp: 2.111,
        inp: 150.6,
        cls: 0.05,
      });
      await makeCwvRun({
        pageId: pageAlpha.id,
        projectId: project.id,
        capturedAt: new Date("2026-07-05T00:00:00.000Z"),
        lcp: 3,
        inp: 300,
        cls: 0.2,
      });

      await mockSession(owner.id);
      const result = await callEndpoint<{
        cwvData: Array<Record<string, unknown>>;
      }>(handler, { params: { cuid: project.cuid } });

      // Hand-check: alpha, zeta — url ascending.
      expect(result.cwvData.map((r) => r.url)).toEqual([
        "https://cwv.example.com/alpha",
        "https://cwv.example.com/zeta",
      ]);

      const zeta = result.cwvData.find(
        (r) => r.url === "https://cwv.example.com/zeta",
      );
      const alpha = result.cwvData.find(
        (r) => r.url === "https://cwv.example.com/alpha",
      );

      // zeta uses the newer run only (lcp 2.111 -> 2.11, cls 0.05), both
      // "good". The run stores a lab INP of 150.6, which is never reported.
      expect(zeta).toMatchObject({
        lcp: 2.11,
        lcpStatus: "good",
        inp: null,
        inpStatus: null,
        cls: 0.05,
        clsStatus: "good",
      });
      // alpha's single run (lcp 3, cls 0.2) is "needs-improvement"; its lab
      // INP of 300 is not reported.
      expect(alpha).toMatchObject({
        lcp: 3,
        lcpStatus: "needs-improvement",
        inp: null,
        inpStatus: null,
        cls: 0.2,
        clsStatus: "needs-improvement",
      });

      expect(result).toMatchSnapshot();
    });
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "cwv-owner-2" });
      const other = await makeUser({ id: "cwv-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-cwv-guarded",
      });

      // Non-vacuous: dropping the `eq(projects.userId, session.user.id)`
      // clause would resolve the owner's project for this intruder session.
      await mockSession(other.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
