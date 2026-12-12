import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";

/**
 * A stand-in for the provider's backlinks endpoints that rejects what the real
 * one rejects: unknown fields, a scheme or `www.` on a domain target, a
 * relative page address, more than 8 filter conditions, an unknown
 * `rank_scale`, a malformed or too early `date_from`, a history for anything
 * but a domain. A refused request answers 40501 at cost 0, and the tests
 * assert that none were sent.
 */

export type Sent = { path: string; body: Record<string, unknown> };

export type FakeProvider = {
  sent: Sent[];
  /** Requests the fake refused as invalid (a paid call that must fail). */
  refused: Sent[];
  /** The account has no backlinks subscription: 40204, no charge. */
  notActivated: boolean;
  /** The next call times out (it may have been billed). */
  timeoutNext: boolean;
  /** Summary values; `null` answers 40102 (nothing known about the target). */
  summary: Record<string, unknown> | null;
  /** History items; the default is three months. */
  historyItems: Record<string, unknown>[];
  /** Makes a summary call answer with this status code and the full price. */
  failSummaryWith: number | null;
  /** Makes a history call answer with this status code and the full price. */
  failHistoryWith: number | null;
  /** Makes a history call answer with this error status at cost 0 (a refusal). */
  refuseHistoryWith: number | null;
  /** Called before each answer; lets a test hold the provider. */
  beforeAnswer: (() => Promise<void>) | null;
  reset: () => void;
  transport: DataForSeoTransport;
};

const TASK_USD = 0.024;
const ROW_USD = 0.000036;
const SUMMARY_FIELDS = new Set([
  "target",
  "include_subdomains",
  "include_indirect_links",
  "exclude_internal_backlinks",
  "internal_list_limit",
  "backlinks_status_type",
  "backlinks_filters",
  "rank_scale",
  "tag",
]);
const HISTORY_FIELDS = new Set([
  "target",
  "date_from",
  "date_to",
  "rank_scale",
  "tag",
]);

export const DEFAULT_SUMMARY = {
  rank: 41,
  backlinks: 1200,
  backlinks_spam_score: 12,
  broken_backlinks: 4,
  broken_pages: 3,
  referring_domains: 80,
  referring_pages: 400,
  info: { target_spam_score: 5 },
};

function item(
  date: string,
  backlinks: number,
  over: Record<string, unknown> = {},
) {
  return {
    type: "backlinks_history",
    date,
    rank: 30,
    backlinks,
    new_backlinks: 10,
    lost_backlinks: 2,
    referring_domains: 50,
    new_referring_domains: 3,
    lost_referring_domains: 1,
    ...over,
  };
}

export const DEFAULT_HISTORY = [
  item("2026-10-31 00:00:00 +00:00", 900),
  item("2026-11-30 00:00:00 +00:00", 1000),
  item("2026-12-31 00:00:00 +00:00", 1100),
];

/** Problems of one request body, in the provider's terms. */
function problems(path: string, body: Record<string, unknown>): string[] {
  const out: string[] = [];
  const history = path.endsWith("/history/live");
  const allowed = history ? HISTORY_FIELDS : SUMMARY_FIELDS;
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) out.push(`unknown field ${key}`);
  }
  const target = body.target;
  if (typeof target !== "string" || target === "") {
    out.push("target is required");
  } else if (history || !/^https?:\/\//.test(target)) {
    if (/^https?:\/\//.test(target) || target.startsWith("www.")) {
      out.push("a domain target has no scheme and no www");
    }
    if (target.includes("/")) out.push("a domain target has no path");
  }
  if (
    /^https?:\/\//.test(String(target)) &&
    body.include_subdomains !== undefined
  ) {
    out.push("a page has no include_subdomains");
  }
  if (
    body.backlinks_status_type !== undefined &&
    !["all", "live", "lost"].includes(String(body.backlinks_status_type))
  ) {
    out.push("unknown backlinks_status_type");
  }
  if (
    body.rank_scale !== undefined &&
    body.rank_scale !== "one_hundred" &&
    body.rank_scale !== "one_thousand"
  ) {
    out.push("unknown rank_scale");
  }
  if (!history && body.backlinks_filters !== undefined) {
    const filters = body.backlinks_filters as unknown[];
    const conditions = filters
      .flat(Infinity)
      .filter(
        (part) => Array.isArray(part) || (part !== "and" && part !== "or"),
      );
    const count = Array.isArray(filters[0])
      ? filters.filter(Array.isArray).length
      : 1;
    if (count > 8 || conditions.length === 0)
      out.push("1 to 8 filter conditions");
    if (filters[0] !== "backlink_spam_score" && !Array.isArray(filters[0])) {
      out.push("unknown filter field");
    }
  }
  if (history) {
    const from = body.date_from;
    if (typeof from !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      out.push("date_from is YYYY-MM-DD");
    } else if (from < "2019-01-01") {
      out.push("date_from before 2019-01-01");
    }
  }
  return out;
}

export function createFakeProvider(): FakeProvider {
  const fake: FakeProvider = {
    sent: [],
    refused: [],
    notActivated: false,
    timeoutNext: false,
    summary: DEFAULT_SUMMARY,
    historyItems: DEFAULT_HISTORY,
    failSummaryWith: null,
    failHistoryWith: null,
    refuseHistoryWith: null,
    beforeAnswer: null,
    reset() {
      fake.sent = [];
      fake.refused = [];
      fake.notActivated = false;
      fake.timeoutNext = false;
      fake.summary = DEFAULT_SUMMARY;
      fake.historyItems = DEFAULT_HISTORY;
      fake.failSummaryWith = null;
      fake.failHistoryWith = null;
      fake.refuseHistoryWith = null;
      fake.beforeAnswer = null;
    },
    transport: async (request) => {
      const path = new URL(request.url).pathname;
      const body = (
        JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
      )[0]!;
      const record = { path, body };
      const wrap = (
        status: number,
        cost: number,
        result: unknown[] | null,
      ) => ({
        status: 200,
        json: {
          status_code: 20000,
          cost,
          tasks: [
            {
              id: `task-${fake.sent.length}`,
              status_code: status,
              cost,
              result,
            },
          ],
        },
      });

      const invalid = problems(path, body);
      if (invalid.length > 0) {
        fake.refused.push(record);
        return wrap(40501, 0, null);
      }
      fake.sent.push(record);
      if (fake.beforeAnswer) await fake.beforeAnswer();
      if (fake.timeoutNext) {
        fake.timeoutNext = false;
        throw new DataForSeoTransportError("timeout", "timed out", null, path);
      }
      if (fake.notActivated) return wrap(40204, 0, null);

      if (path.endsWith("/summary/live")) {
        if (fake.failSummaryWith !== null) {
          return wrap(fake.failSummaryWith, TASK_USD + ROW_USD, null);
        }
        if (fake.summary === null) return wrap(40102, 0, null);
        return wrap(20000, TASK_USD + ROW_USD, [
          { target: body.target, ...fake.summary },
        ]);
      }
      if (path.endsWith("/history/live")) {
        if (fake.refuseHistoryWith !== null) {
          return wrap(fake.refuseHistoryWith, 0, null);
        }
        if (fake.failHistoryWith !== null) {
          return wrap(fake.failHistoryWith, TASK_USD, null);
        }
        const items = fake.historyItems;
        return wrap(20000, TASK_USD + ROW_USD * items.length, [
          { target: body.target, items },
        ]);
      }
      throw new Error(`unexpected path ${path}`);
    },
  };
  return fake;
}

export async function clearProviderRedis() {
  const redis = getRedis();
  const keys = [
    ...(await redis.keys("provider:*")),
    ...(await redis.keys("backlink-archive:*")),
  ];
  if (keys.length > 0) await redis.del(...keys);
}
