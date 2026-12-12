import {
  FAKE_SITE_HOST,
  type FakeAnswer,
  type FakeRequest,
  type FakeSourceOptions,
} from "./analytics-fake-server";

/**
 * A fake Plausible in the shape of the public Stats API (v2) and Sites API:
 * one site. UNVERIFIED like `providers/plausible-fields.ts`.
 */

export type FakePlausibleOptions = FakeSourceOptions & {
  /** Rejects day and entry page grouped together. */
  rejectCombined?: boolean;
  /** Results per answer, to force paging. */
  pageSize?: number;
};

type Numbers = { visits: number; visitors: number; bounces: number };

export function fakePlausible(options: FakePlausibleOptions) {
  return (request: FakeRequest): FakeAnswer => {
    if (request.headers.authorization !== `Bearer ${options.token}`) {
      return { status: 401, body: { error: "Invalid API key or site ID." } };
    }
    const site = {
      domain: FAKE_SITE_HOST,
      timezone: options.timeZone ?? "Europe/Berlin",
    };
    const path = request.url.pathname;
    if (path === "/api/v1/sites") {
      return { body: { sites: [site], meta: { after: null, limit: 100 } } };
    }
    if (path.startsWith("/api/v1/sites/")) {
      return path.endsWith(`/${FAKE_SITE_HOST}`)
        ? { body: site }
        : { status: 404, body: { error: "Site could not be found" } };
    }
    if (path !== "/api/v2/query") return { status: 404 };

    const query = JSON.parse(request.body) as {
      site_id: string;
      metrics: string[];
      date_range: string | [string, string];
      dimensions?: string[];
      filters?: unknown[];
      pagination?: { limit: number; offset: number };
    };
    if (query.site_id !== FAKE_SITE_HOST) {
      return { status: 401, body: { error: "Invalid API key or site ID." } };
    }
    if (typeof query.date_range === "string") {
      return { body: { results: [{ dimensions: [], metrics: [0] }] } };
    }
    const dimensions = query.dimensions ?? [];
    if (
      options.rejectCombined &&
      dimensions.includes("time:day") &&
      dimensions.includes("visit:entry_page")
    ) {
      return { status: 400, body: { error: "Invalid dimensions" } };
    }
    const organic =
      JSON.stringify(query.filters) ===
      JSON.stringify([["is", "visit:channel", ["Organic Search"]]]);
    if (!organic) return { status: 400, body: { error: "No channel filter" } };

    const [from, to] = query.date_range;
    const metrics = (n: Numbers) => [
      n.visits,
      n.visitors,
      Math.round((n.bounces / n.visits) * 100),
    ];
    const rows: { dimensions: string[]; metrics: number[] }[] = [];
    for (const [date, day] of Object.entries(options.days).sort()) {
      if (date < from || date > to) continue;
      const pages = dimensions.includes("visit:entry_page")
        ? (day.pages ?? [])
        : [{ path: "", ...day }];
      for (const page of pages) {
        rows.push({
          dimensions: dimensions.map((dimension) =>
            dimension === "time:day"
              ? date
              : dimension === "visit:entry_page"
                ? page.path
                : FAKE_SITE_HOST,
          ),
          metrics: metrics(page),
        });
      }
    }
    const offset = query.pagination?.offset ?? 0;
    const limit = options.pageSize ?? query.pagination?.limit ?? 10_000;
    return {
      body: {
        results: rows.slice(offset, offset + limit),
        meta: { total_rows: rows.length },
      },
    };
  };
}
