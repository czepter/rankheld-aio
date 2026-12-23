import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SetupFacts } from "~~/shared/utils/project-setup-checklist";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  findSetupFactsByProjectId: vi.fn(),
  findByUserAndKey: vi.fn(),
  upsert: vi.fn(),
  getAnalyticsGate: vi.fn(),
  mayConnectAnalytics: vi.fn(),
  analyticsAccessOfSource: vi.fn(),
}));

vi.mock("#server/services/analytics/connect-access", () => ({
  mayConnectAnalytics: mocks.mayConnectAnalytics,
  analyticsAccessOfSource: mocks.analyticsAccessOfSource,
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/project-setup.repo", () => ({
  findSetupFactsByProjectId: mocks.findSetupFactsByProjectId,
}));
vi.mock("#server/services/analytics/gate", () => ({
  getAnalyticsGate: mocks.getAnalyticsGate,
}));
vi.mock("#server/repositories/user-property.repo", () => ({
  findByUserAndKey: mocks.findByUserAndKey,
  upsert: mocks.upsert,
}));

const { ServiceError } = await import("#server/services/errors");
const { getProjectSetupProgress, dismissProjectSetupChecklist } =
  await import("../setup-progress");

const USER = "user-1";
const CUID = "prj_abc";
const NOW = new Date("2026-11-10T12:00:00.000Z");

const none: SetupFacts = {
  hasProperty: false,
  hasConnection: false,
  reauthRequired: false,
  hasSynced: false,
  hasSyncError: false,
  hasActiveKeyword: false,
  hasPages: false,
  hasOkSitemap: false,
  hasAnnotation: false,
};
const synced: SetupFacts = {
  ...none,
  hasProperty: true,
  hasConnection: true,
  hasSynced: true,
};

const stateOf = (
  progress: Awaited<ReturnType<typeof getProjectSetupProgress>>,
  key: string,
) => progress.steps.find((step) => step.key === key)?.state;

describe("getProjectSetupProgress", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.analyticsAccessOfSource.mockResolvedValue({ visible: true });
    mocks.getAnalyticsGate.mockResolvedValue({
      configured: true,
      status: "missing",
    });
    mocks.requireProjectAccess.mockResolvedValue({ id: 5, cuid: CUID });
    mocks.findSetupFactsByProjectId.mockResolvedValue(none);
    mocks.findByUserAndKey.mockResolvedValue(null);
  });

  it("shows a new project with five open steps", async () => {
    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.steps).toHaveLength(5);
    expect(stateOf(progress, "gscConnected")).toBe("todo");
    expect(progress.doneCount).toBe(0);
    expect(progress.totalCount).toBe(5);
    expect(progress.visible).toBe(true);
    expect(progress.dismissalStale).toBe(false);
  });

  it("carries the analytics gate next to the steps", async () => {
    mocks.getAnalyticsGate.mockResolvedValue({
      configured: true,
      status: "reauth",
    });
    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.gates).toEqual({ analytics: "reauth" });
  });

  it("leaves the analytics gate out where the areas are not shown", async () => {
    mocks.analyticsAccessOfSource.mockResolvedValue({ visible: false });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.gates).toEqual({});
  });

  it("checks ownership first and propagates its 404", async () => {
    mocks.requireProjectAccess.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      getProjectSetupProgress(USER, CUID, NOW),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.requireProjectAccess).toHaveBeenCalledWith(
      USER,
      CUID,
      "project.read",
    );
    expect(mocks.findSetupFactsByProjectId).not.toHaveBeenCalled();
    expect(mocks.findByUserAndKey).not.toHaveBeenCalled();
  });

  it("asks the repository once, for this project, with a 90 day sitemap window", async () => {
    await getProjectSetupProgress(USER, CUID, NOW);

    expect(mocks.findSetupFactsByProjectId).toHaveBeenCalledTimes(1);
    const [projectId, since] = mocks.findSetupFactsByProjectId.mock
      .calls[0] as [number, Date];
    expect(projectId).toBe(5);
    expect(since.toISOString()).toBe("2026-08-12T12:00:00.000Z");
  });

  it("reads the dismissal under a key that belongs to this project", async () => {
    await getProjectSetupProgress(USER, CUID, NOW);

    expect(mocks.findByUserAndKey).toHaveBeenCalledWith(
      USER,
      `project-setup-checklist-dismissed:${CUID}`,
    );
  });

  it("marks first data done from last_sync_at with no job rows involved", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue(synced);

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(stateOf(progress, "gscConnected")).toBe("done");
    expect(stateOf(progress, "gscFirstData")).toBe("done");
  });

  it("sets gscConnected to attention on reauth", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue({
      ...synced,
      reauthRequired: true,
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(stateOf(progress, "gscConnected")).toBe("attention");
    expect(progress.steps[0]?.detail).toBe("reauth");
  });

  it("does not let an unrelated error flip first data on a fresh project", async () => {
    // The repository only raises hasSyncError for this project's own property
    // (integration test); with a connected, never-synced property and no such
    // flag the step is running, not attention.
    mocks.findSetupFactsByProjectId.mockResolvedValue({
      ...none,
      hasProperty: true,
      hasConnection: true,
      hasSyncError: false,
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(stateOf(progress, "gscFirstData")).toBe("running");
  });

  it("flips first data to attention on a property error", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue({
      ...none,
      hasProperty: true,
      hasConnection: true,
      hasSyncError: true,
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(stateOf(progress, "gscFirstData")).toBe("attention");
  });

  it("hides the card once every step is done", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue({
      ...synced,
      hasActiveKeyword: true,
      hasOkSitemap: true,
      hasAnnotation: true,
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.doneCount).toBe(5);
    expect(progress.visible).toBe(false);
  });

  it("keeps a dismissed card hidden when only an optional step is missing", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue(synced);
    mocks.findByUserAndKey.mockResolvedValue({
      value: { openRequired: [], dismissedAt: NOW.toISOString() },
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.visible).toBe(false);
  });

  it("brings a dismissed card back when a required step stops working", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue({
      ...synced,
      reauthRequired: true,
    });
    mocks.findByUserAndKey.mockResolvedValue({
      value: { openRequired: [], dismissedAt: NOW.toISOString() },
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.visible).toBe(true);
  });

  it("reports a stale dismissal after a recorded step was completed", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue(synced);
    mocks.findByUserAndKey.mockResolvedValue({
      value: {
        openRequired: ["gscConnected", "gscFirstData"],
        dismissedAt: NOW.toISOString(),
      },
    });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.visible).toBe(false);
    expect(progress.dismissalStale).toBe(true);
  });

  it("treats a malformed stored dismissal as none", async () => {
    mocks.findByUserAndKey.mockResolvedValue({ value: "garbage" });

    const progress = await getProjectSetupProgress(USER, CUID, NOW);

    expect(progress.visible).toBe(true);
  });

  it("answers 404 when the project disappears between lookup and facts", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue(null);

    await expect(
      getProjectSetupProgress(USER, CUID, NOW),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("dismissProjectSetupChecklist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAnalyticsGate.mockResolvedValue({
      configured: true,
      status: "missing",
    });
    mocks.requireProjectAccess.mockResolvedValue({ id: 5, cuid: CUID });
    mocks.findSetupFactsByProjectId.mockResolvedValue(none);
    mocks.findByUserAndKey.mockResolvedValue(null);
    mocks.upsert.mockResolvedValue(undefined);
  });

  it("stores the required steps that are open right now, computed by the server", async () => {
    const progress = await dismissProjectSetupChecklist(USER, CUID, NOW);

    expect(mocks.upsert).toHaveBeenCalledWith(
      USER,
      `project-setup-checklist-dismissed:${CUID}`,
      {
        openRequired: ["gscConnected", "gscFirstData"],
        dismissedAt: NOW.toISOString(),
      },
      NOW,
    );
    expect(progress.visible).toBe(false);
  });

  it("stores only the steps still open when some are done", async () => {
    mocks.findSetupFactsByProjectId.mockResolvedValue({
      ...none,
      hasProperty: true,
      hasConnection: true,
    });

    await dismissProjectSetupChecklist(USER, CUID, NOW);

    expect(mocks.upsert.mock.calls[0]?.[2]).toEqual({
      openRequired: ["gscFirstData"],
      dismissedAt: NOW.toISOString(),
    });
  });

  it("writes nothing for a project the user does not own", async () => {
    mocks.requireProjectAccess.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      dismissProjectSetupChecklist(USER, CUID, NOW),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("takes no step list from the caller", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../setup-progress.ts", import.meta.url)),
      "utf8",
    );
    const start = source.indexOf(
      "export async function dismissProjectSetupChecklist",
    );
    expect(start).toBeGreaterThan(-1);
    const signature = source.slice(start, source.indexOf("{", start));
    expect(signature).not.toMatch(/openRequired|steps/);
  });
});
