import type { EventHandler } from "h3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLanguages,
  dataforseoLocations,
  keywordMetricsRefreshes,
  user,
} from "#server/db/schema.postgres";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import {
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { createTablesFakeProvider } from "#server/test/backlink-tables-fake-provider";
import { clearProviderRedis } from "#server/test/backlinks-fake-provider";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

/**
 * `spend.ownersSeeAmounts` (RANKH-43) over every paid route: with the setting
 * off an owner gets no USD figure from an answer or a refusal; with it on the
 * same call names them.
 */

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const { updateAccountTrackingSettings } =
  await import("#server/services/account/tracking-settings");

const DE = 2276;
const market = { locationCode: DE, languageCode: "de" };

const tables = createTablesFakeProvider();
let taskNo = 0;

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  if (path.includes("/backlinks/")) return tables.transport(request);
  const tasks = JSON.parse(request.body ?? "[]") as Record<string, unknown>[];
  if (path.endsWith("/task_post")) {
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.0006 * tasks.length,
        tasks: tasks.map(() => ({
          id: `task-${++taskNo}`,
          status_code: 20100,
          cost: 0.0006,
        })),
      },
    };
  }
  const items = path.endsWith("/serp_competitors/live")
    ? [{ domain: "rival.de", avg_position: 3, keywords_count: 1, etv: 5 }]
    : path.endsWith("/relevant_pages/live")
      ? [
          {
            page_address: "https://example.org/a",
            metrics: { organic: { etv: 10, count: 3 } },
          },
        ]
      : path.endsWith("/domain_rank_overview/live")
        ? [{ metrics: { organic: { etv: 99, count: 7 } } }]
        : [
            {
              keyword: "hotel jena",
              search_volume: 90,
              keyword_info: { search_volume: 90, cpc: 0.4 },
              keyword_data: {
                keyword: "hotel jena",
                keyword_info: { search_volume: 90, cpc: 0.4 },
              },
              ranked_serp_element: {
                serp_item: {
                  rank_group: 3,
                  etv: 12,
                  url: "https://example.org/hotel",
                },
              },
            },
          ];
  return {
    status: 200,
    json: {
      status_code: 20000,
      cost: 0.0122,
      tasks: [
        {
          id: `task-${++taskNo}`,
          status_code: 20000,
          cost: 0.0122,
          result: [{ total_count: 1, items_count: items.length, items }],
        },
      ],
    },
  };
};

const ROUTES = "#server/api/projects/[cuid]";

async function route(file: string): Promise<EventHandler> {
  return (
    (await import(/* @vite-ignore */ `${ROUTES}/${file}`)) as {
      default: EventHandler;
    }
  ).default;
}

async function seed(ownersSeeAmounts: boolean) {
  await db.insert(dataforseoLocations).values({
    locationCode: DE,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
    labsLanguageCodes: ["de"],
  });
  await db
    .insert(dataforseoLanguages)
    .values({ languageCode: "de", languageName: "German" });
  await db.insert(user).values({
    id: "admin-1",
    name: "Admin",
    email: "admin@example.com",
    emailVerified: true,
    role: "admin",
  });
  await updateInstanceSettings("admin-1", {
    "backlinks.enabled": true,
    "spend.ownersSeeAmounts": ownersSeeAmounts,
  });
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  await mockSession(owner.id);
  return { ...project, userId: owner.id };
}

type Answer = {
  status: number;
  body: unknown;
  headers: Record<string, string>;
  data: unknown;
  message: string;
};

async function call(
  cuid: string,
  file: string,
  options: {
    body?: unknown;
    query?: Record<string, string>;
    params?: Record<string, string>;
    method?: string;
  },
): Promise<Answer> {
  try {
    const result = await callEndpointWithResponse<unknown>(await route(file), {
      ...options,
      params: { cuid, ...options.params },
    });
    return {
      status: result.statusCode,
      body: result.body,
      headers: result.headers,
      data: undefined,
      message: "",
    };
  } catch (error) {
    const failure = error as {
      statusCode?: number;
      statusMessage?: string;
      data?: unknown;
    };
    if (failure.statusCode === undefined) throw error;
    return {
      status: failure.statusCode,
      body: undefined,
      headers: {},
      data: failure.data,
      message: failure.statusMessage ?? "",
    };
  }
}

/** Every number under a key that names a USD amount, anywhere in the answer. */
function amounts(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, i) => amounts(entry, `${path}[${i}]`));
  }
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, entry]) =>
    /usd/i.test(key) && typeof entry === "number"
      ? [`${path}.${key}`]
      : amounts(entry, `${path}.${key}`),
  );
}

function amountsOf(answer: Answer): string[] {
  const exportCost = answer.headers["x-export-cost"] ?? "";
  return [
    ...amounts(answer.body, "body"),
    ...amounts(answer.data, "data"),
    ...(/USD/.test(answer.message) ? [`message: ${answer.message}`] : []),
    ...(exportCost === "" ? [] : ["header x-export-cost"]),
  ];
}

type Request = Parameters<typeof call>[2];

type Case = {
  name: string;
  file: string;
  /** Requests that put something there to read; not asserted. */
  before?: [string, Request][];
  request: (hidden: boolean) => Request;
  status?: number | number[];
  /** Where an owner who may not see amounts gets another status. */
  hiddenStatus?: number;
};

const post = (body: unknown): Request => ({ body });
const fixed = (request: Request) => () => request;
const tooLow = (body: Record<string, unknown>) =>
  fixed(post({ ...body, maxCostUsd: 0 }));

const target = { target: "example.org", ...market };
const link = { target: "example.org" };
const seeds = { seeds: ["hotel jena"], ...market };
const discovery = { keywords: ["hotel jena"], ...market };
const gap = { competitors: ["rival.de"], ...market };
const preview = { keyword: "hotel jena", ...market };
const lines = { text: "hotel jena\nhotel weimar", ...market };
const loadAll = {
  table: "links",
  load: "all",
  rows: 100,
  format: "csv",
  locale: "de",
  ...link,
};

const domain = "research/domain";
const keywords = "research/keywords";
const competitors = "research/competitors";
const keywordGap = "research/keyword-gap";
const backlinks = "research/backlinks";

const CASES: Case[] = [
  ...["overview", "keywords", "pages"].flatMap((kind): Case[] => [
    {
      name: `domain ${kind} estimate`,
      file: `${domain}/estimate.post`,
      request: fixed(post({ kind, ...target })),
    },
    {
      name: `domain ${kind}`,
      file: `${domain}/${kind}.post`,
      request: fixed(post(target)),
    },
    {
      name: `domain ${kind} above the maximum`,
      file: `${domain}/${kind}.post`,
      request: tooLow(target),
      status: 422,
      hiddenStatus: 200,
    },
  ]),
  {
    name: "keyword research estimate",
    file: `${keywords}/estimate.post`,
    request: fixed(post(seeds)),
  },
  {
    name: "keyword research",
    file: `${keywords}/index.post`,
    request: fixed(post(seeds)),
  },
  {
    name: "keyword research above the maximum",
    file: `${keywords}/index.post`,
    request: tooLow(seeds),
    status: 422,
    hiddenStatus: 200,
  },
  {
    name: "competitor discovery estimate",
    file: `${competitors}/estimate.post`,
    request: fixed(post(discovery)),
  },
  {
    name: "competitor discovery",
    file: `${competitors}/index.post`,
    request: fixed(post(discovery)),
  },
  {
    name: "competitor discovery above the maximum",
    file: `${competitors}/index.post`,
    request: tooLow(discovery),
    status: 422,
    hiddenStatus: 200,
  },
  {
    name: "keyword gap estimate",
    file: `${keywordGap}/estimate.post`,
    request: fixed(post(gap)),
  },
  {
    name: "keyword gap",
    file: `${keywordGap}/index.post`,
    request: fixed(post(gap)),
  },
  {
    name: "keyword gap above the maximum",
    file: `${keywordGap}/index.post`,
    request: tooLow(gap),
    status: 422,
    hiddenStatus: 200,
  },
  ...["summary", "history"].flatMap((kind): Case[] => [
    {
      name: `backlink ${kind} estimate`,
      file: `${backlinks}/estimate.post`,
      request: fixed(post({ kind, ...link })),
    },
    {
      name: `backlink ${kind}`,
      file: `${backlinks}/${kind}.post`,
      request: fixed(post(link)),
    },
    {
      name: `backlink ${kind} above the maximum`,
      file: `${backlinks}/${kind}.post`,
      request: tooLow(link),
      status: 422,
      hiddenStatus: 200,
    },
  ]),
  ...[
    ["links", "links"],
    ["referring_domains", "referring-domains"],
    ["pages", "pages"],
  ].flatMap(([kind, file]): Case[] => [
    {
      name: `backlink ${kind} estimate`,
      file: `${backlinks}/estimate.post`,
      request: fixed(post({ kind, ...link })),
    },
    {
      name: `backlink ${kind} table`,
      file: `${backlinks}/${file}.post`,
      request: fixed(post(link)),
    },
    {
      name: `backlink ${kind} table above the maximum`,
      file: `${backlinks}/${file}.post`,
      request: tooLow(link),
      status: 422,
      hiddenStatus: 200,
    },
  ]),
  {
    name: "backlinks reopen",
    file: `${backlinks}/reopen.post`,
    before: [[`${backlinks}/summary.post`, post(link)]],
    request: fixed(post(link)),
  },
  {
    name: "backlink table reopen",
    file: `${backlinks}/tables/reopen.post`,
    before: [[`${backlinks}/links.post`, post(link)]],
    request: fixed(post({ table: "links", ...link })),
  },
  {
    name: "Alle laden estimate",
    file: `${backlinks}/estimate.post`,
    request: fixed(
      post({ kind: "load_all", table: "links", rows: 100, ...link }),
    ),
  },
  {
    name: "Alle laden without confirmation",
    file: `${backlinks}/tables/export.post`,
    request: fixed(post(loadAll)),
    status: 400,
  },
  {
    name: "Alle laden",
    file: `${backlinks}/tables/export.post`,
    request: (hidden) =>
      post({
        ...loadAll,
        ...(hidden ? { confirmed: true } : { maxCostUsd: 1 }),
      }),
  },
  {
    name: "Alle laden above the maximum",
    file: `${backlinks}/tables/export.post`,
    request: tooLow(loadAll),
    status: 422,
    hiddenStatus: 200,
  },
  {
    name: "archive estimate",
    file: `${backlinks}/estimate.post`,
    request: fixed(post({ kind: "archive", interval: "weekly", ...link })),
  },
  {
    name: "archive on without confirmation",
    file: "backlinks/archive.put",
    request: fixed({ body: { interval: "weekly" }, method: "PUT" }),
    status: 400,
  },
  {
    name: "archive on",
    file: "backlinks/archive.put",
    request: (hidden) => ({
      method: "PUT",
      body: {
        interval: "weekly",
        ...(hidden ? { confirmed: true } : { maxCostUsd: 1 }),
      },
    }),
  },
  {
    name: "archive above the maximum",
    file: "backlinks/archive.put",
    request: fixed({
      method: "PUT",
      body: { interval: "weekly", maxCostUsd: 0 },
    }),
    status: 422,
    hiddenStatus: 200,
  },
  {
    name: "saved keyword import preview",
    file: "saved-keywords/import/preview.post",
    request: fixed(post(lines)),
  },
  {
    name: "saved keyword import with metrics",
    file: "saved-keywords/import.post",
    request: fixed(post({ ...lines, fetchMetrics: true })),
  },
  {
    name: "saved keyword import above the maximum",
    file: "saved-keywords/import.post",
    request: tooLow({ ...lines, fetchMetrics: true }),
    status: 422,
    hiddenStatus: 200,
  },
  {
    name: "metric refresh estimate",
    file: "keyword-metrics/estimate.post",
    before: [["saved-keywords/import.post", post(lines)]],
    request: fixed(post({ target: "saved", scope: "all" })),
  },
  {
    name: "metric refresh",
    file: "keyword-metrics/refresh.post",
    before: [["saved-keywords/import.post", post(lines)]],
    request: fixed(post({ target: "saved", scope: "all" })),
    status: 202,
  },
  {
    name: "metric refresh above the maximum",
    file: "keyword-metrics/refresh.post",
    before: [["saved-keywords/import.post", post(lines)]],
    request: tooLow({ target: "saved", scope: "all" }),
    status: 422,
    hiddenStatus: 202,
  },
  {
    name: "rank tracking add above the maximum",
    file: "tracked-keywords/index.post",
    request: tooLow({ keywords: ["hotel jena"] }),
    status: 422,
    hiddenStatus: 200,
  },
  {
    name: "result page preview estimate",
    file: "serp-previews/estimate.post",
    request: fixed(post(preview)),
  },
  {
    name: "result page preview",
    file: "serp-previews/index.post",
    request: fixed(post(preview)),
    status: 201,
  },
  {
    name: "result page preview above the maximum",
    file: "serp-previews/index.post",
    request: tooLow(preview),
    status: 422,
    hiddenStatus: 201,
  },
];

/** Cases whose answer carries no amount at all, whatever the setting says. */
const NO_AMOUNT_EVER = new Set([
  "saved keyword import with metrics",
  "metric refresh",
  "backlinks reopen",
  "backlink table reopen",
  "result page preview",
]);

const metrics = { target: "saved", scope: "all" };
const imported: [string, Request][] = [
  ["saved-keywords/import.post", post(lines)],
];

/** Every paid route that takes `maxCostUsd`, with a body it accepts. */
const CONFIRMABLE: [
  name: string,
  file: string,
  body: Record<string, unknown>,
  status: number,
  before?: [string, Request][],
][] = [
  ["domain overview", `${domain}/overview.post`, target, 200],
  ["domain keywords", `${domain}/keywords.post`, target, 200],
  ["domain pages", `${domain}/pages.post`, target, 200],
  ["keyword research", `${keywords}/index.post`, seeds, 200],
  ["competitor discovery", `${competitors}/index.post`, discovery, 200],
  ["keyword gap", `${keywordGap}/index.post`, gap, 200],
  ["backlink summary", `${backlinks}/summary.post`, link, 200],
  ["backlink history", `${backlinks}/history.post`, link, 200],
  ["backlink links", `${backlinks}/links.post`, link, 200],
  ["referring domains", `${backlinks}/referring-domains.post`, link, 200],
  ["linked pages", `${backlinks}/pages.post`, link, 200],
  [
    "saved keyword import with metrics",
    "saved-keywords/import.post",
    { ...lines, fetchMetrics: true },
    200,
  ],
  ["metric refresh", "keyword-metrics/refresh.post", metrics, 202, imported],
  [
    "rank tracking add",
    "tracked-keywords/index.post",
    { keywords: ["hotel jena"] },
    200,
  ],
  ["result page preview", "serp-previews/index.post", preview, 201],
];

describeIntegration("owner amounts on every paid route", () => {
  beforeEach(async () => {
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    tables.reset();
    setDataForSeoTransport(transport);
  });

  afterEach(() => {
    setDataForSeoTransport(null);
    Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
    Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
  });

  it.each([
    ["forecast", "serp-cost-estimate.get", { method: "GET" }],
    [
      "add",
      "serp-cost-estimate.post",
      post({ action: "add", keywords: ["hotel jena"] }),
    ],
  ] as [string, string, Request][])(
    "rank tracking %s estimate and ranges",
    async (_name, file, request) => {
      for (const seesAmounts of [false, true]) {
        await withCleanDb(async () => {
          const project = await seed(seesAmounts);
          await updateAccountTrackingSettings(project.userId, {
            monthlyBudgetUsd: 10,
          });
          const answer = await call(project.cuid, file, request);
          expect(answer.status, answer.message).toBe(200);
          const { estimate } = answer.body as {
            estimate: { maxUsd: number | null; amountsVisible: boolean };
          };
          expect(estimate.amountsVisible).toBe(seesAmounts);
          expect(estimate.maxUsd === null).toBe(!seesAmounts);
          if (seesAmounts) expect(amountsOf(answer)).not.toEqual([]);
          else expect(amountsOf(answer)).toEqual([]);
        });
      }
    },
  );

  it.each(CONFIRMABLE)(
    "%s takes confirmed instead of an amount",
    async (_name, file, body, status, before = []) => {
      await withCleanDb(async () => {
        const project = await seed(false);
        for (const [first, request] of before) {
          await call(project.cuid, first, request);
        }
        const answer = await call(
          project.cuid,
          file,
          post({ ...body, confirmed: true }),
        );
        expect(answer.status, answer.message).toBe(status);
        expect(amountsOf(answer)).toEqual([]);
      });
    },
  );

  it("holds a confirmed run to the server's estimate only without amounts", async () => {
    for (const seesAmounts of [false, true]) {
      await withCleanDb(async () => {
        const project = await seed(seesAmounts);
        await call(project.cuid, "saved-keywords/import.post", post(lines));
        await call(
          project.cuid,
          "keyword-metrics/refresh.post",
          post({ ...metrics, confirmed: true }),
        );
        const [run] = await db.select().from(keywordMetricsRefreshes);
        if (seesAmounts) expect(run!.maxCostUsd).toBeNull();
        else expect(run!.maxCostUsd).toBeGreaterThan(0);
      });
    }
  });

  it("rank tracking bulk estimate", async () => {
    for (const seesAmounts of [false, true]) {
      await withCleanDb(async () => {
        const project = await seed(seesAmounts);
        const { keywords } = (
          await call(
            project.cuid,
            "tracked-keywords/index.post",
            post({ keywords: ["hotel jena"] }),
          )
        ).body as { keywords: { id: string }[] };
        /* Set after the keyword is tracked, so the check has a budget to report. */
        await updateAccountTrackingSettings(project.userId, {
          monthlyBudgetUsd: 10,
        });
        const answer = await call(
          project.cuid,
          "serp-cost-estimate.post",
          post({
            action: "bulk",
            ids: keywords.map((keyword) => keyword.id),
            fetchFrequency: "high",
          }),
        );
        expect(answer.status, answer.message).toBe(200);
        const { budget } = answer.body as { budget: object | null };
        expect(budget === null).toBe(!seesAmounts);
        if (seesAmounts) expect(amountsOf(answer)).not.toEqual([]);
        else expect(amountsOf(answer)).toEqual([]);
      });
    }
  });

  /* A ceiling of 0 would otherwise answer "is the price above this?" for free:
     without visible amounts it only counts as confirmation. */
  it.each<[string, string, Request, number]>([
    ["domain overview", `${domain}/overview.post`, post(target), 200],
    ["Alle laden", `${backlinks}/tables/export.post`, post(loadAll), 200],
    [
      "archive on",
      "backlinks/archive.put",
      { method: "PUT", body: { interval: "weekly" } },
      200,
    ],
    [
      "adding tracked keywords",
      "tracked-keywords/index.post",
      post({ keywords: ["hotel jena"] }),
      200,
    ],
  ])("ignores a hidden maximum: %s", async (_name, file, request, status) => {
    for (const seesAmounts of [false, true]) {
      /* A cached answer is free and passes any ceiling. */
      await clearProviderRedis();
      await withCleanDb(async () => {
        const project = await seed(seesAmounts);
        const answer = await call(project.cuid, file, {
          ...request,
          body: { ...(request!.body as object), maxCostUsd: 0 },
        });
        expect(answer.status, answer.message).toBe(seesAmounts ? 422 : status);
      });
    }
  });

  it("an add above the planned budget warns only with amounts and goes through", async () => {
    for (const seesAmounts of [false, true]) {
      await withCleanDb(async () => {
        const project = await seed(seesAmounts);
        await updateAccountTrackingSettings(project.userId, {
          monthlyBudgetUsd: 0,
        });
        const estimate = await call(
          project.cuid,
          "serp-cost-estimate.post",
          post({ action: "add", keywords: ["hotel jena"] }),
        );
        const { budget } = estimate.body as {
          budget: { exceeds: boolean } | null;
        };
        expect(budget?.exceeds ?? null).toBe(seesAmounts ? true : null);

        const added = await call(
          project.cuid,
          "tracked-keywords/index.post",
          post({ keywords: ["hotel jena"] }),
        );
        expect(added.status, added.message).toBeLessThan(300);
      });
    }
  });

  it("the account cost overview", async () => {
    for (const seesAmounts of [false, true]) {
      await withCleanDb(async () => {
        const project = await seed(seesAmounts);
        await updateAccountTrackingSettings(project.userId, {
          monthlyBudgetUsd: 10,
        });
        await call(
          project.cuid,
          "tracked-keywords/index.post",
          post({ keywords: ["hotel jena"] }),
        );
        const handler = (await import("#server/api/account/tracking-costs.get"))
          .default;
        const { body } = await callEndpointWithResponse<{
          amountsVisible: boolean;
          budgetUsd: number | null;
          projects: { monthlyUnits: number; month: { units: number } }[];
        }>(handler, { method: "GET" });
        expect(body.amountsVisible).toBe(seesAmounts);
        expect(body.projects[0]!.monthlyUnits).toBeGreaterThan(0);
        if (seesAmounts) expect(body.budgetUsd).toBe(10);
        else expect(amounts(body)).toEqual([]);
      });
    }
  });

  it.each(CASES)("$name", async (testCase) => {
    for (const seesAmounts of [false, true]) {
      await clearProviderRedis();
      await withCleanDb(async () => {
        const project = await seed(seesAmounts);
        for (const [file, request] of testCase.before ?? []) {
          const ready = await call(project.cuid, file, request);
          expect(ready.status, `${file}: ${ready.message}`).toBeLessThan(300);
        }
        const answer = await call(
          project.cuid,
          testCase.file,
          testCase.request(!seesAmounts),
        );
        expect(answer.status, answer.message).toBe(
          (seesAmounts ? undefined : testCase.hiddenStatus) ??
            testCase.status ??
            200,
        );
        const found = amountsOf(answer);
        if (!seesAmounts) expect(found).toEqual([]);
        else if (!NO_AMOUNT_EVER.has(testCase.name)) {
          expect(found, "the case proves nothing").not.toEqual([]);
        }
      });
    }
  });
});
