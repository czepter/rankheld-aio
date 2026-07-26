// getProjectSyncStatuses (server/utils/project-sync-status.ts) parses
// gsc_daily.fetched_at — a `timestamp` column with no timezone attached —
// via a bare `new Date(rawString)`. That parses as the HOST'S local
// timezone, not UTC, so on a non-UTC machine (e.g. CEST) the resulting
// instant is shifted by the local UTC offset relative to the other
// timezone-aware columns (project_gsc_properties.last_sync_at) it is
// compared against. Left unpinned, this snapshot's `lastSyncAt` value would
// differ between a UTC CI runner and a CEST/PST developer machine — the
// exact "byte-identical across machines" failure mode this harness exists
// to prevent. Pinning TZ=UTC here (production/CI environments run UTC)
// removes that machine-dependence without touching the endpoint or the
// sync-status service being characterized.
process.env.TZ = "UTC";

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/projects characterization", () => {
  let handler: typeof import("#server/api/projects/index.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/index.get")).default;
  });

  it("matches the committed response contract", async () => {
    // The endpoint computes its own 30-day metrics window from a bare
    // `new Date()` call (not the pinned FIXED_NOW clock, and not injectable).
    // Left unmocked, that window walks forward with the real wall clock every
    // day this suite runs, so the seeded gsc_daily rows below (2026-07-10/11)
    // would eventually fall outside the window and the frozen clicks/
    // impressions/avgCtr/avgPosition values would silently drift to zero.
    // Pinning only the Date constructor (not timers/setTimeout, which the pg
    // driver relies on) keeps the endpoint's internal "now" equal to the
    // fixture's FIXED_NOW forever, so this snapshot cannot rot with time.
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

    try {
      await withCleanDb(async () => {
        const user = await makeUser({ id: "char-user" });

        const synced = await makeProject({
          userId: user.id,
          cuid: "char-project-synced",
          name: "Synced Project",
          rootUrl: "https://synced.example.com",
        });
        const property = await makeGscProperty({
          projectId: synced.id,
          userId: user.id,
          propertyUrl: "sc-domain:synced.example.com",
          lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
          lastSyncStatus: "completed",
        });

        await makeDaily({
          propertyId: property.id,
          date: "2026-07-10",
          clicks: 40,
          impressions: 1000,
          ctr: 0.04,
          position: 7.5,
          fetchedAt: new Date("2026-07-14T03:05:00.000Z"),
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-11",
          clicks: 60,
          impressions: 1400,
          ctr: 0.0428,
          position: 6.5,
          fetchedAt: new Date("2026-07-14T03:05:00.000Z"),
        });

        await makeProject({
          userId: user.id,
          cuid: "char-project-bare",
          name: "Bare Project",
          rootUrl: "https://bare.example.com",
        });

        await mockSession(user.id);
        const result = await callEndpoint<{
          projects: Array<Record<string, unknown>>;
        }>(handler);

        const normalized = {
          projects: result.projects
            .map((project) => ({
              ...project,
              verifiedAt: "<created-date>",
            }))
            .sort((a, b) => String(a.id).localeCompare(String(b.id))),
        };

        expect(normalized).toMatchSnapshot();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the fixed clock assumption valid", () => {
    expect(FIXED_NOW.toISOString()).toBe("2026-07-15T12:00:00.000Z");
  });
});
