import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(async () => ({
    id: 10,
    cuid: "proj_1",
    rootUrl: "https://example.com",
  })),
  getLocationByCode: vi.fn(async () => ({
    locationCode: 2276,
    locationName: "Germany",
  })),
  listLanguages: vi.fn(async () => [
    { languageCode: "de", languageName: "German" },
  ]),
  getInstanceSetting: vi.fn(async () => 3),
  amountsVisibleTo: vi.fn(async () => true),
  findPendingByKey: vi.fn(async () => undefined),
  findFreshByKey: vi.fn(async () => undefined),
  countPending: vi.fn(async () => 0),
  lockProjectForStart: vi.fn(async () => {}),
  insertPreview: vi.fn(async (row: Record<string, unknown>) => ({
    id: 99,
    ...row,
    state: "pending",
    readsOk: 0,
    readsFailed: 0,
    result: null,
    chargedUsd: null,
    failureReason: null,
    createdAt: new Date("2026-12-27T10:00:00Z"),
    completedAt: null,
    expiresAt: null,
  })),
  insertReads: vi.fn(async () => {}),
  applyPostedSlots: vi.fn(async () => {}),
  failPendingPreview: vi.fn(async () => {}),
  setPostedCost: vi.fn(async () => {}),
  lockForClose: vi.fn(async () => null),
  listReads: vi.fn(async () => []),
  findById: vi.fn(async () => ({
    id: 99,
    cuid: "preview_cuid_1",
    projectId: 10,
    keyword: "seo tool",
    normalizedKeyword: "seo tool",
    locationCode: 2276,
    languageCode: "de",
    device: "desktop",
    depth: 10,
    readsRequested: 3,
    readsOk: 0,
    readsFailed: 0,
    state: "pending",
    result: null,
    chargedUsd: 0.0036,
    failureReason: null,
    createdAt: new Date("2026-12-27T10:00:00Z"),
    completedAt: null,
    expiresAt: null,
  })),
  listCompetitors: vi.fn(async () => []),
  dataForSeoRequest: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/services/dataforseo/reference-data", () => ({
  getLocationByCode: mocks.getLocationByCode,
  listLanguages: mocks.listLanguages,
}));
vi.mock("#server/services/settings/instance-settings", () => ({
  getInstanceSetting: mocks.getInstanceSetting,
}));
vi.mock("#server/services/spend/amounts-visible", () => ({
  amountsVisibleTo: mocks.amountsVisibleTo,
}));
vi.mock("#server/services/spend/owner-amounts", () => ({
  hidingAmounts: async (_actor: unknown, fn: () => Promise<unknown>) => fn(),
  shownEstimate: async (_actor: unknown, value: unknown) => value,
  agreedCeiling: async () => 1,
}));
vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: async <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("#server/repositories/serp-preview.repo", () => ({
  findPendingByKey: mocks.findPendingByKey,
  findFreshByKey: mocks.findFreshByKey,
  countPending: mocks.countPending,
  lockProjectForStart: mocks.lockProjectForStart,
  insertPreview: mocks.insertPreview,
  insertReads: mocks.insertReads,
  applyPostedSlots: mocks.applyPostedSlots,
  failPendingPreview: mocks.failPendingPreview,
  setPostedCost: mocks.setPostedCost,
  lockForClose: mocks.lockForClose,
  listReads: mocks.listReads,
  findById: mocks.findById,
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: mocks.listCompetitors,
}));
vi.mock("#server/services/provider/queued-post", () => ({
  postQueuedTasks: async (
    _scope: unknown,
    options: {
      prepare: () => Promise<void>;
      post: () => Promise<
        {
          providerTaskId: string | null;
          costUsd: number | null;
          rejectedStatusCode?: number;
        }[]
      >;
      record: (result: {
        unconfirmed: boolean;
        slots: {
          providerTaskId: string | null;
          costUsd: number | null;
          rejectedStatusCode?: number;
        }[];
        actualUsd: number;
        chargedUsd: number;
        reservationId: string;
      }) => Promise<void>;
    },
  ) => {
    await options.prepare();
    const slots = await options.post();
    await options.record({
      unconfirmed: false,
      slots,
      actualUsd: 0.0036,
      chargedUsd: 0.0036,
      reservationId: "res_1",
    });
  },
}));
vi.mock("#server/infra/provider/dataforseo-http", () => ({
  dataForSeoRequest: mocks.dataForSeoRequest,
  readDataForSeoConfig: () => ({
    login: "user",
    password: "pass",
    baseUrl: "https://api.dataforseo.com",
  }),
  isDataForSeoConfigured: () => true,
}));

const { startSerpPreview } = await import("../serp-preview");

describe("startSerpPreview — load_async_ai_overview per read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enables load_async_ai_overview only on Read 1 and disables it on Reads 2..N", async () => {
    mocks.dataForSeoRequest.mockResolvedValue({
      status_code: 20000,
      tasks: [
        { id: "dfs-read-1", status_code: 20100, cost: 0.0018 },
        { id: "dfs-read-2", status_code: 20100, cost: 0.0012 },
        { id: "dfs-read-3", status_code: 20100, cost: 0.0012 },
      ],
    });

    await startSerpPreview("user_1", "proj_1", {
      keyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop",
      depth: 10,
      reads: 3,
      confirmedCost: true,
    });

    expect(mocks.dataForSeoRequest).toHaveBeenCalledTimes(1);
    const [method, path, body] = mocks.dataForSeoRequest.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>[],
    ];
    expect(method).toBe("POST");
    expect(path).toBe("/v3/serp/google/organic/task_post");
    expect(body).toHaveLength(3);
    expect(body.map((task) => task.load_async_ai_overview)).toEqual([
      true,
      false,
      false,
    ]);
    // Tags correspond to reads 1, 2, 3 in order.
    expect(body.map((task) => String(task.tag).endsWith("|1"))).toEqual([
      true,
      false,
      false,
    ]);
    expect(body.map((task) => String(task.tag).endsWith("|2"))).toEqual([
      false,
      true,
      false,
    ]);
    expect(body.map((task) => String(task.tag).endsWith("|3"))).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("keeps load_async_ai_overview: true on a single-read preview", async () => {
    mocks.dataForSeoRequest.mockResolvedValue({
      status_code: 20000,
      tasks: [{ id: "dfs-read-1", status_code: 20100, cost: 0.0018 }],
    });

    await startSerpPreview("user_1", "proj_1", {
      keyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop",
      depth: 10,
      reads: 1,
      confirmedCost: true,
    });

    const [, , body] = mocks.dataForSeoRequest.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>[],
    ];
    expect(body).toHaveLength(1);
    expect(body[0]?.load_async_ai_overview).toBe(true);
  });
});
