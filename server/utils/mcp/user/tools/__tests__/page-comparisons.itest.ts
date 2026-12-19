/**
 * The page comparison tools of the user MCP, driven through `wrapTool` against
 * the test database: the confirm flow, the real services, the queue and the
 * address check stubbed, the provider replaced by the backlink fake.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pageComparisonBacklinkReads, user } from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import {
  clearProviderRedis,
  createFakeProvider,
} from "#server/test/backlinks-fake-provider";
import { makePageComparison } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { fillComparisonSignals } from "#server/test/measure-seed";
import { seedKeyword, serpItem } from "#server/test/page-comparison-seed";
import {
  wrapTool,
  type ToolCallResult,
  type ToolRunContext,
  type UserToolDef,
} from "#server/utils/mcp/sdk/tool-wrapper";

import deLocale from "~~/i18n/locales/de";
import enLocale from "~~/i18n/locales/en";
import { translator } from "~~/shared/utils/messages";

const queueMocks = vi.hoisted(() => ({
  add: vi.fn(async () => undefined),
  getJob: vi.fn(async () => null),
}));
vi.mock("#server/workers/queues", () => ({
  queues: {
    pageComparison: { add: queueMocks.add, getJob: queueMocks.getJob },
  },
}));
vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => ({
    url: new URL(url),
    address: "93.184.216.34",
  }),
}));

const { rankheldListPageComparisonsDef, rankheldGetPageComparisonDef } =
  await import("../page-comparisons");
const {
  rankheldGetPageComparisonCandidatesDef,
  rankheldStartPageComparisonDef,
  rankheldFetchPageComparisonBacklinksDef,
  rankheldCreateComparisonMeasureDef,
} = await import("../page-comparisons");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");

const fake = createFakeProvider();
const SECRET = "page-comparison-mcp-secret-32-characters";
const audit = { insert: async () => {} };
const PER_PAGE_USD = 0.024036;

const URLS = [
  "https://meine-seite.example/hochzeit/",
  "https://rivale-beispiel.de/a/",
  "https://zweite-beispiel.de/b/",
];

function ctxFor(userId: string): ToolRunContext {
  return {
    principal: {
      kind: "user",
      userId,
      clientId: "pc-client",
      scopes: [
        "rankheld:analysis:read",
        "rankheld:keyword:write",
        "rankheld:annotation:write",
      ],
    },
    sessionId: "pc-session",
    requestId: "pc-request",
    secret: SECRET,
    nowMs: () => 1_800_000_000_000,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests drive heterogeneous defs
type Def = UserToolDef<any>;

const call = (def: Def, userId: string, input: Record<string, unknown>) =>
  wrapTool(def, { audit })(input, ctxFor(userId));

/** A client's whole write call: the preview, then the confirm. */
async function confirmed(
  def: Def,
  userId: string,
  input: Record<string, unknown>,
): Promise<{ preview: Record<string, unknown>; result: ToolCallResult }> {
  const first = await call(def, userId, input);
  expect(first.isError, first.content[0]?.text).toBeFalsy();
  const envelope = first.structuredContent as {
    confirmToken: string;
    preview: Record<string, unknown>;
  };
  return {
    preview: envelope.preview,
    result: await call(def, userId, {
      ...input,
      confirmToken: envelope.confirmToken,
    }),
  };
}

const answer = (result: ToolCallResult) =>
  result.structuredContent as Record<string, unknown>;

async function seed(status: "running" | "done" = "done") {
  const seeded = await seedKeyword({
    items: [
      serpItem(2, "rivale-beispiel.de", "/a/"),
      serpItem(5, "meine-seite.example", "/hochzeit/"),
    ],
  });
  const comparison = await makePageComparison({
    projectId: seeded.project.id,
    trackedKeywordId: seeded.tracked.id,
    status,
    pages: URLS.map((url, slot) => ({
      slot: slot as 0 | 1 | 2,
      url,
      status: status === "done" ? ("done" as const) : ("queued" as const),
      rank: slot === 0 ? 5 : slot === 1 ? 2 : null,
    })),
  });
  return { ...seeded, comparison };
}

async function enableBacklinks() {
  await db
    .insert(user)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
  await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
}

beforeEach(async () => {
  vi.clearAllMocks();
  fake.reset();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(fake.transport);
  await clearProviderRedis();
});

afterEach(() => {
  setDataForSeoTransport(null);
  Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
  Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
});

describeIntegration("page comparison tools: reads", () => {
  it("lists, opens and offers candidates for a seeded comparison", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked, comparison } = await seed();

      const list = await call(rankheldListPageComparisonsDef, owner.id, {
        project_cuid: project.cuid,
        tracked_keyword_cuid: tracked.cuid,
      });
      expect(list.isError, list.content[0]?.text).toBeFalsy();
      const listed = answer(list) as {
        items: { id: string; pages: unknown[] }[];
        nextBefore: string | null;
      };
      expect(listed.items.map((item) => item.id)).toEqual([comparison.cuid]);
      expect(listed.items[0]!.pages).toHaveLength(3);
      expect(listed.nextBefore).toBeNull();

      const opened = await call(rankheldGetPageComparisonDef, owner.id, {
        project_cuid: project.cuid,
        page_comparison_cuid: comparison.cuid,
      });
      expect(opened.isError, opened.content[0]?.text).toBeFalsy();
      expect(answer(opened)).toMatchObject({
        id: comparison.cuid,
        keyword: "hochzeitsfotograf jena",
        status: "done",
        measures: {},
        positionHistory: {
          weeks: expect.any(Array),
          series: expect.any(Array),
        },
      });
      expect((answer(opened).pages as unknown[]).length).toBe(3);

      const lean = await call(rankheldGetPageComparisonDef, owner.id, {
        project_cuid: project.cuid,
        page_comparison_cuid: comparison.cuid,
        include_positions: false,
      });
      expect(answer(lean)).not.toHaveProperty("positionHistory");

      const candidates = await call(
        rankheldGetPageComparisonCandidatesDef,
        owner.id,
        { project_cuid: project.cuid, tracked_keyword_cuid: tracked.cuid },
      );
      expect(answer(candidates)).toMatchObject({
        keyword: "hochzeitsfotograf jena",
        maxRivals: 2,
        own: { defaultUrl: "https://meine-seite.example/hochzeit/" },
        dailyCap: { used: 0, max: 5 },
        running: null,
      });
    }));

  it("gives the page's agent text as Markdown for format markdown", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked, comparison } = await seed();
      await fillComparisonSignals(comparison);
      const input = {
        project_cuid: project.cuid,
        page_comparison_cuid: comparison.cuid,
        format: "markdown",
      };
      const result = await call(rankheldGetPageComparisonDef, owner.id, input);
      expect(result.isError, result.content[0]?.text).toBeFalsy();
      const reply = answer(result) as {
        format: string;
        id: string;
        status: string;
        markdown: string;
      };
      expect(reply).toMatchObject({
        format: "markdown",
        id: comparison.cuid,
        status: "done",
      });
      const { markdown } = reply;
      const de = translator(deLocale);
      expect(markdown).toContain(
        `# ${de("pageComparison.agent.heading", { keyword: "hochzeitsfotograf jena" })}`,
      );
      for (const key of [
        "score",
        "gaps",
        "position",
        "search",
        "content",
        "headings",
        "terms",
        "lighthouse",
        "trust",
        "links",
      ]) {
        expect(markdown, key).toContain(
          `## ${de(`pageComparison.sections.${key}`)}`,
        );
      }
      expect(markdown).toContain("meine-seite.example");
      expect(markdown).toContain(
        `| ${de("pageComparison.agent.positionWeek")} |`,
      );
      expect(markdown).toContain(
        `/serp-tracking/rankings/${tracked.cuid}/page-comparison`,
      );
      for (const bad of ["null", "undefined", "NaN", "[object Object]"]) {
        expect(markdown, bad).not.toContain(bad);
      }

      const english = answer(
        await call(rankheldGetPageComparisonDef, owner.id, {
          ...input,
          locale: "en",
        }),
      ) as { markdown: string };
      expect(english.markdown).toContain(
        `# ${translator(enLocale)("pageComparison.agent.heading", { keyword: "hochzeitsfotograf jena" })}`,
      );
    }));

  it("answers an unknown comparison like an unknown project", () =>
    withCleanDb(async () => {
      const { user: owner, project } = await seed();
      const result = await call(rankheldGetPageComparisonDef, owner.id, {
        project_cuid: project.cuid,
        page_comparison_cuid: "does-not-exist",
      });
      expect(result).toEqual({
        content: [{ type: "text", text: "Project not found" }],
        isError: true,
      });
    }));
});

describeIntegration("page comparison tools: start", () => {
  const startInput = (
    project: string,
    tracked: string,
    over: Record<string, unknown> = {},
  ) => ({
    project_cuid: project,
    tracked_keyword_cuid: tracked,
    own_url: "https://meine-seite.example/hochzeit/",
    rival_urls: ["https://rivale-beispiel.de/a/"],
    ...over,
  });

  it("previews, starts on confirm, enqueues, and refuses a second start", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seedKeyword();

      const first = await confirmed(
        rankheldStartPageComparisonDef,
        owner.id,
        startInput(project.cuid, tracked.cuid),
      );
      expect(first.preview).toMatchObject({
        status: "ready",
        ownUrl: "https://meine-seite.example/hochzeit/",
        dailyCap: { used: 0, max: 5 },
        running: null,
      });
      expect(first.result.isError, first.result.content[0]?.text).toBeFalsy();
      const started = answer(first.result) as {
        status: string;
        comparison: { id: string; status: string };
      };
      expect(started.status).toBe("started");
      expect(started.comparison.status).toBe("running");
      expect(queueMocks.add).toHaveBeenCalledTimes(1);

      const second = await confirmed(
        rankheldStartPageComparisonDef,
        owner.id,
        startInput(project.cuid, tracked.cuid),
      );
      expect(second.preview).toMatchObject({
        status: "comparison_running",
        comparisonId: started.comparison.id,
        running: { id: started.comparison.id },
      });
      expect(second.result.isError).toBeFalsy();
      expect(answer(second.result)).toMatchObject({
        status: "comparison_running",
        comparisonId: started.comparison.id,
      });
      expect(queueMocks.add).toHaveBeenCalledTimes(1);

      const polled = await call(rankheldGetPageComparisonDef, owner.id, {
        project_cuid: project.cuid,
        page_comparison_cuid: started.comparison.id,
      });
      expect(answer(polled)).toMatchObject({ status: "running" });
    }));

  it("needs a token before anything is created", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seedKeyword();
      const forged = await call(rankheldStartPageComparisonDef, owner.id, {
        ...startInput(project.cuid, tracked.cuid),
        confirmToken: "forged",
      });
      expect(forged.isError).toBe(true);
      expect(queueMocks.add).not.toHaveBeenCalled();
    }));

  it.each([
    [
      { own_url: "https://fremde-seite.example/x" },
      { status: "own_url_foreign_domain", field: "own_url" },
    ],
    [
      { rival_urls: ["https://rivale-beispiel.de/a/", "not a url"] },
      { status: "invalid_url", field: "rival_urls.1" },
    ],
    [
      { rival_urls: ["https://meine-seite.example/hochzeit"] },
      { status: "duplicate_url" },
    ],
  ])("answers the refusal %#, in the preview and on confirm", (over, want) =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seedKeyword();
      const { preview, result } = await confirmed(
        rankheldStartPageComparisonDef,
        owner.id,
        startInput(project.cuid, tracked.cuid, over),
      );
      expect(preview).toMatchObject(want);
      expect(result.isError).toBeFalsy();
      expect(answer(result)).toMatchObject(want);
      expect(queueMocks.add).not.toHaveBeenCalled();
    }),
  );

  it("answers daily_cap_reached with the cap and the reset", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seedKeyword();
      for (let i = 0; i < 5; i += 1) {
        await makePageComparison({
          projectId: project.id,
          trackedKeywordId: tracked.id,
          status: "done",
          createdAt: new Date(),
        });
      }
      const { result } = await confirmed(
        rankheldStartPageComparisonDef,
        owner.id,
        startInput(project.cuid, tracked.cuid),
      );
      expect(result.isError).toBeFalsy();
      expect(answer(result)).toMatchObject({
        status: "daily_cap_reached",
        cap: 5,
        resetsAt: expect.stringMatching(/T00:00:00\.000Z$/),
      });
    }));

  it("answers queue_unavailable when the job cannot be added", () =>
    withCleanDb(async () => {
      const { user: owner, project, tracked } = await seedKeyword();
      queueMocks.add.mockRejectedValueOnce(new Error("redis down"));
      const { result } = await confirmed(
        rankheldStartPageComparisonDef,
        owner.id,
        startInput(project.cuid, tracked.cuid),
      );
      expect(answer(result)).toMatchObject({ status: "queue_unavailable" });
    }));
});

describeIntegration("page comparison tools: backlinks", () => {
  const input = (project: string, comparison: string, over = {}) => ({
    project_cuid: project,
    page_comparison_cuid: comparison,
    ...over,
  });
  const reads = () => db.select().from(pageComparisonBacklinkReads);

  it("previews the price, then reads and stores the pages at the previewed ceiling", () =>
    withCleanDb(async () => {
      await enableBacklinks();
      await updateInstanceSettings("admin-1", {
        "spend.ownersSeeAmounts": true,
      });
      const { user: owner, project, comparison } = await seed();

      // The first preview prices the read; a paid read is then confirmed on a
      // second preview whose arguments carry that price as the ceiling.
      const priced = await call(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid),
      );
      const quote = (answer(priced).preview ?? {}) as {
        maxUsd: number;
        next?: string;
      };
      expect(quote.maxUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);
      expect(quote.next).toContain("max_cost_usd");

      const { preview, result } = await confirmed(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid, { max_cost_usd: quote.maxUsd }),
      );
      expect(preview).toMatchObject({ units: 3, cached: false });
      expect(preview.maxUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);
      expect(result.isError, result.content[0]?.text).toBeFalsy();
      const read = answer(result) as {
        pages: { slot: number; backlinks: { backlinks: number } | null }[];
        costUsd: number;
      };
      expect(read.pages.map((p) => p.slot)).toEqual([0, 1, 2]);
      expect(read.pages[0]!.backlinks).toMatchObject({ backlinks: 1200 });
      expect(read.costUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);
      expect(fake.sent).toHaveLength(3);
      expect(await reads()).toHaveLength(3);

      const opened = await call(rankheldGetPageComparisonDef, owner.id, {
        project_cuid: project.cuid,
        page_comparison_cuid: comparison.cuid,
      });
      const pages = answer(opened).pages as {
        backlinks: { referringDomains: number } | null;
      }[];
      expect(pages[1]!.backlinks).toMatchObject({ referringDomains: 80 });

      // A second read is answered by the cache: free, nothing sent.
      const again = await confirmed(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid),
      );
      expect(again.preview).toMatchObject({ cached: true, maxUsd: 0 });
      expect((answer(again.result) as { costUsd: number }).costUsd).toBe(0);
      expect(fake.sent).toHaveLength(3);

      // refresh always pays.
      const refreshed = await confirmed(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid, {
          refresh: true,
          slots: [1],
          max_cost_usd: 0.05,
        }),
      );
      expect(refreshed.preview).toMatchObject({ units: 1, cached: false });
      expect(fake.sent).toHaveLength(4);
    }));

  it("refuses a price above max_cost_usd with an actionable message and sends nothing", () =>
    withCleanDb(async () => {
      await enableBacklinks();
      await updateInstanceSettings("admin-1", {
        "spend.ownersSeeAmounts": true,
      });
      const { user: owner, project, comparison } = await seed();
      const { result } = await confirmed(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid, { max_cost_usd: 0.01 }),
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("maxCostUsd");
      expect(fake.sent).toHaveLength(0);
      expect(await reads()).toHaveLength(0);
    }));

  it("refuses a paid read confirmed without a ceiling and sends nothing", () =>
    withCleanDb(async () => {
      await enableBacklinks();
      await updateInstanceSettings("admin-1", {
        "spend.ownersSeeAmounts": true,
      });
      const { user: owner, project, comparison } = await seed();
      // What the preview showed no longer holds at the confirm: the token
      // carries no price, so the run must not invent one.
      const { result } = await confirmed(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid),
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("maxCostUsd");
      expect(fake.sent).toHaveLength(0);
      expect(await reads()).toHaveLength(0);
    }));

  it("hides the amounts from an owner who may not see them, and still runs on confirm", () =>
    withCleanDb(async () => {
      await enableBacklinks();
      await updateInstanceSettings("admin-1", {
        "spend.ownersSeeAmounts": false,
      });
      const { user: owner, project, comparison } = await seed();
      const { preview, result } = await confirmed(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid, { slots: [0] }),
      );
      expect(preview).toMatchObject({
        units: 1,
        amountsVisible: false,
        expectedUsd: null,
        maxUsd: null,
      });
      expect(result.isError, result.content[0]?.text).toBeFalsy();
      expect(answer(result).costUsd).toBeNull();
      expect(JSON.stringify(answer(result))).not.toContain("0.024");
      expect(fake.sent).toHaveLength(1);
    }));

  it("says so when backlinks are not enabled on the instance", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await seed();
      const first = await call(
        rankheldFetchPageComparisonBacklinksDef,
        owner.id,
        input(project.cuid, comparison.cuid),
      );
      expect(first.isError).toBe(true);
      expect(first.content[0]!.text).toContain("not switched on");
      expect(fake.sent).toHaveLength(0);
    }));
});

describeIntegration("page comparison tools: measure from a gap", () => {
  it("makes one measure per gap and shows it in the comparison", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await seed();
      await fillComparisonSignals(comparison);
      const open = async () =>
        answer(
          await call(rankheldGetPageComparisonDef, owner.id, {
            project_cuid: project.cuid,
            page_comparison_cuid: comparison.cuid,
          }),
        ) as {
          derived: { gaps: { key: string }[] };
          measures: Record<string, { id: string; title: string }>;
        };
      const before = await open();
      const gapKey = before.derived.gaps[0]!.key;
      expect(before.measures).toEqual({});

      const input = {
        project_cuid: project.cuid,
        page_comparison_cuid: comparison.cuid,
        gap_key: gapKey,
        title: "Mehr Text schreiben",
      };
      const first = await confirmed(
        rankheldCreateComparisonMeasureDef,
        owner.id,
        input,
      );
      expect(first.result.isError, first.result.content[0]?.text).toBeFalsy();
      expect(answer(first.result)).toMatchObject({ created: true });

      const after = await open();
      expect(after.measures[gapKey]).toMatchObject({
        title: "Mehr Text schreiben",
      });

      const again = await confirmed(
        rankheldCreateComparisonMeasureDef,
        owner.id,
        input,
      );
      expect(answer(again.result)).toMatchObject({ created: false });
      expect(Object.keys((await open()).measures)).toEqual([gapKey]);

      const unknown = await confirmed(
        rankheldCreateComparisonMeasureDef,
        owner.id,
        { ...input, gap_key: "no-such-gap" },
      );
      expect(unknown.result.isError).toBe(true);
    }));
});
