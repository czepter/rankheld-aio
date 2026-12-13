import {
  FAKE_SITE_HOST,
  type FakeAnswer,
  type FakeRequest,
  type FakeSourceOptions,
} from "./analytics-fake-server";

/**
 * A fake Umami in the shape of its public REST API: one website. UNVERIFIED
 * like `providers/umami-fields.ts`.
 */

export const FAKE_UMAMI_WEBSITE = "5f0c2a1e-7d34-4b8e-9a51-2f6d3c9b8e10";

export type FakeUmamiOptions = FakeSourceOptions & {
  /** Before 3.4.0: no API keys, so no key is accepted. */
  tooOld?: boolean;
};

export function fakeUmami(options: FakeUmamiOptions) {
  return (request: FakeRequest): FakeAnswer => {
    const refused = { status: 401, body: { error: "Unauthorized" } };
    // Own installations serve under /api, the hosted service under /v1.
    const path = request.url.pathname.replace(/^\/(api|v1)(?=\/)/, "");
    if (path === "/me/api-keys") {
      return options.tooOld ? { status: 404 } : refused;
    }
    if (
      options.tooOld ||
      request.headers.authorization !== `Bearer ${options.token}`
    ) {
      return refused;
    }
    const website = {
      id: FAKE_UMAMI_WEBSITE,
      name: "Shop",
      domain: FAKE_SITE_HOST,
    };
    if (path === "/websites") {
      return { body: { data: [website], count: 1, page: 1, pageSize: 100 } };
    }
    const base = `/websites/${FAKE_UMAMI_WEBSITE}`;
    if (path === base) return { body: website };
    if (!path.startsWith(`${base}/`)) return refused;

    if (!request.url.searchParams.get("referrer")?.startsWith("re.")) {
      return { status: 400, body: { error: "No organic filter" } };
    }
    // The calendar day of the asked instant in the website's zone.
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: options.timeZone ?? "Europe/Berlin",
    }).format(Number(request.url.searchParams.get("startAt")));
    const day = options.days[date];
    if (path === `${base}/stats`) {
      return {
        body: {
          pageviews: day?.visits ?? 0,
          visitors: day?.visitors ?? 0,
          visits: day?.visits ?? 0,
          bounces: 0,
          totaltime: 0,
          comparison: {},
        },
      };
    }
    if (path === `${base}/metrics/expanded`) {
      const offset = Number(request.url.searchParams.get("offset") ?? 0);
      const limit = Number(request.url.searchParams.get("limit") ?? 500);
      return {
        body: (day?.pages ?? []).slice(offset, offset + limit).map((page) => ({
          name: page.path,
          pageviews: page.visits,
          visitors: page.visitors,
          visits: page.visits,
          bounces: 0,
          totaltime: 0,
        })),
      };
    }
    return { status: 404 };
  };
}
