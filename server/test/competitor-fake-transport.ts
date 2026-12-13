import type { DataForSeoTransport } from "#server/infra/provider/dataforseo-http";

/**
 * A fake provider for the competitor discovery and keyword gap tests.
 *
 * It rejects what the real provider rejects (the documented limits), so a
 * builder that sends an invalid request fails here the way it would live:
 * more than 200 keywords, a limit above 1,000, an unknown item type, a missing
 * market, a negative offset. A rejection that the real provider bills is
 * configurable, so the tests can check billed failures.
 */

export type FakeSent = { path: string; body: Record<string, unknown> };

export type FakeRanked = {
  /** Rows the domain has in the market. */
  total: number;
  /** Builds the row at `index` (0-based, in the order of the list). */
  item: (index: number) => unknown;
};

export type FakeBehaviour = {
  sent: FakeSent[];
  competitors: unknown[];
  /** Per domain; a domain without an entry answers an empty list. */
  ranked: Map<string, FakeRanked>;
  /** Makes the next matching call fail: returns a task status code and its cost. */
  failWhen:
    ((call: FakeSent) => { statusCode: number; cost: number } | null) | null;
};

export function newFake(): FakeBehaviour {
  return { sent: [], competitors: [], ranked: new Map(), failWhen: null };
}

export const SERP_COMPETITORS_PATH =
  "/v3/dataforseo_labs/google/serp_competitors/live";
export const RANKED_KEYWORDS_PATH =
  "/v3/dataforseo_labs/google/ranked_keywords/live";

export function rankedItem(
  keyword: string,
  rank: number,
  over: { volume?: number | null; etv?: number } = {},
) {
  return {
    keyword_data: {
      keyword,
      keyword_info: { search_volume: over.volume ?? 1000, cpc: 0.5 },
      keyword_properties: { keyword_difficulty: 30 },
    },
    ranked_serp_element: {
      serp_item: {
        rank_group: rank,
        etv: over.etv ?? 10,
        url: `https://example.org/${encodeURIComponent(keyword)}`,
      },
    },
  };
}

function rejection(message: string) {
  return {
    status: 200,
    json: {
      status_code: 20000,
      cost: 0,
      tasks: [
        {
          id: "rejected",
          status_code: 40501,
          status_message: message,
          cost: 0,
          result: null,
        },
      ],
    },
  };
}

function wrap(
  items: unknown[] | null,
  total: number | null,
  cost: number,
  id: number,
) {
  return {
    status: 200,
    json: {
      status_code: 20000,
      cost,
      tasks: [
        {
          id: `task-${id}`,
          status_code: 20000,
          cost,
          result: [
            { total_count: total, items_count: items?.length ?? 0, items },
          ],
        },
      ],
    },
  };
}

/** Spellings the provider knows, case-sensitive: `DE` and `zh-tw` are refused. */
const LANGUAGE_CODES = new Set(["de", "en", "fr", "zh-TW", "sr-Latn"]);

const ORDER_FIELDS = new Set([
  "ranked_serp_element.serp_item.etv",
  "ranked_serp_element.serp_item.rank_group",
  "keyword_data.keyword",
  "keyword_data.keyword_info.search_volume",
  "keyword_data.keyword_info.cpc",
  "keyword_data.keyword_properties.keyword_difficulty",
  "rating",
  "etv",
  "avg_position",
  "keywords_count",
  "visibility",
]);

function validateOrderBy(value: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > 3) {
    return "order_by takes one to three rules";
  }
  for (const rule of value) {
    const [field, direction, ...rest] = String(rule).split(",");
    if (rest.length > 0 || !ORDER_FIELDS.has(field ?? "")) {
      return `Unknown order_by field ${String(rule)}`;
    }
    if (direction !== "asc" && direction !== "desc") {
      return `Unknown order_by direction ${String(rule)}`;
    }
  }
  return null;
}

function validateCommon(body: Record<string, unknown>): string | null {
  if (typeof body.location_code !== "number") return "Missing location_code";
  if (typeof body.language_code !== "string" || body.language_code === "") {
    return "Missing language_code";
  }
  if (!LANGUAGE_CODES.has(body.language_code)) {
    return `Unknown language_code ${body.language_code}`;
  }
  const order = validateOrderBy(body.order_by);
  if (order) return order;
  const limit = body.limit;
  if (
    limit !== undefined &&
    (!Number.isInteger(limit) || (limit as number) < 1)
  ) {
    return "Invalid limit";
  }
  if ((limit as number | undefined) !== undefined && (limit as number) > 1000) {
    return "Limit is above 1000";
  }
  const offset = body.offset;
  if (
    offset !== undefined &&
    (!Number.isInteger(offset) || (offset as number) < 0)
  ) {
    return "Invalid offset";
  }
  return null;
}

export function fakeTransport(fake: FakeBehaviour): DataForSeoTransport {
  return async (request) => {
    const path = new URL(request.url).pathname;
    const body = (
      JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
    )[0]!;
    const call = { path, body };
    fake.sent.push(call);
    const id = fake.sent.length;

    const bad = validateCommon(body);
    if (bad) return rejection(bad);

    const failure = fake.failWhen?.(call);
    if (failure) {
      return {
        status: 200,
        json: {
          status_code: 20000,
          cost: failure.cost,
          tasks: [
            {
              id: `failed-${id}`,
              status_code: failure.statusCode,
              status_message: "Internal error",
              cost: failure.cost,
              result: null,
            },
          ],
        },
      };
    }

    if (path === SERP_COMPETITORS_PATH) {
      const keywords = body.keywords;
      if (!Array.isArray(keywords) || keywords.length === 0) {
        return rejection("keywords is required");
      }
      if (keywords.length > 200) return rejection("At most 200 keywords");
      if (keywords.some((k) => typeof k !== "string" || k.length === 0)) {
        return rejection("Invalid keyword");
      }
      const types = body.item_types;
      if (
        types !== undefined &&
        (!Array.isArray(types) ||
          types.some(
            (t) =>
              !["organic", "paid", "featured_snippet", "local_pack"].includes(
                String(t),
              ),
          ))
      ) {
        return rejection("Invalid item_types");
      }
      const limit = Number(body.limit ?? 100);
      const items = fake.competitors.slice(0, limit);
      return wrap(
        items,
        fake.competitors.length,
        0.012 + 0.00012 * items.length,
        id,
      );
    }

    if (path === RANKED_KEYWORDS_PATH) {
      const target = String(body.target ?? "");
      // A domain: lower case, no scheme, no path, no www.
      if (!/^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(target)) {
        return rejection(`Invalid target ${target}`);
      }
      const data = fake.ranked.get(target);
      const offset = Number(body.offset ?? 0);
      const limit = Number(body.limit ?? 100);
      const count = data
        ? Math.max(0, Math.min(limit, data.total - offset))
        : 0;
      const items = Array.from({ length: count }, (_, i) =>
        data!.item(offset + i),
      );
      return wrap(
        count === 0 ? null : items,
        data?.total ?? 0,
        0.012 + 0.00012 * count,
        id,
      );
    }
    throw new Error(`unexpected path ${path}`);
  };
}
