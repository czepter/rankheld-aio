import {
  FAKE_SITE_HOST,
  type FakeAnswer,
  type FakeRequest,
  type FakeSourceOptions,
} from "./analytics-fake-server";

/**
 * A fake Matomo in the shape of the public Reporting API: one site, organic
 * search numbers per day and entry page rows. UNVERIFIED like
 * `providers/matomo-fields.ts`.
 */

export type FakeMatomoOptions = FakeSourceOptions & {
  /** Days with visits of any kind, for the unsegmented report. */
  allVisits?: Record<string, number>;
  /** `Goals.get` fails as if the plugin were off. */
  goalsOff?: boolean;
  /** The row an installation folds pages past its limit into. */
  othersRow?: boolean;
};

const SITE = (timeZone: string) => ({
  idsite: "3",
  name: "Example shop",
  main_url: `https://${FAKE_SITE_HOST}`,
  currency: "EUR",
  timezone: timeZone,
});

function datesOf(range: string): string[] {
  const [from, to] = range.split(",") as [string, string];
  const days: string[] = [];
  for (
    let time = Date.parse(from);
    time <= Date.parse(to ?? from);
    time += 86_400_000
  ) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

export function fakeMatomo(options: FakeMatomoOptions) {
  return (request: FakeRequest): FakeAnswer => {
    const { params } = request;
    if (params.get("token_auth") !== options.token) {
      return {
        status: 401,
        body: { result: "error", message: "You can't access this resource" },
      };
    }
    const method = params.get("method");
    const site = SITE(options.timeZone ?? "Europe/Berlin");
    if (method === "SitesManager.getSitesWithAtLeastViewAccess") {
      return { body: [site] };
    }
    if (method === "SitesManager.getSiteFromId") {
      return { body: params.get("idSite") === "3" ? site : [] };
    }

    const dates = datesOf(params.get("date")!);
    const organic = params.get("segment") === "referrerType==search";
    const answer = (value: (date: string) => unknown): FakeAnswer => ({
      body: Object.fromEntries(dates.map((date) => [date, value(date)])),
    });

    if (method === "VisitsSummary.get") {
      return answer((date) => {
        if (!organic) {
          const visits = options.allVisits?.[date];
          return visits ? { nb_visits: visits } : [];
        }
        const day = options.days[date];
        return day
          ? {
              nb_visits: day.visits,
              nb_uniq_visitors: day.visitors,
              bounce_count: day.bounces,
            }
          : [];
      });
    }
    if (method === "Goals.get") {
      if (options.goalsOff) {
        return { body: { result: "error", message: "The plugin is not on" } };
      }
      return answer((date) => {
        const day = options.days[date];
        return day?.conversions === undefined
          ? []
          : { nb_conversions: day.conversions, revenue: day.revenue ?? 0 };
      });
    }
    if (method === "Actions.getEntryPageUrls") {
      return answer((date) => {
        const pages = options.days[date]?.pages ?? [];
        const rows: Record<string, unknown>[] = pages.map((page) => ({
          label: page.path,
          url: `https://${FAKE_SITE_HOST}${page.path}`,
          entry_nb_visits: page.visits,
          entry_nb_uniq_visitors: page.visitors,
          entry_bounce_count: page.bounces,
        }));
        if (options.othersRow && rows.length > 0) {
          rows.push({
            label: "Others",
            is_summary: true,
            entry_nb_visits: 99,
            entry_nb_uniq_visitors: 90,
            entry_bounce_count: 40,
          });
        }
        return rows;
      });
    }
    return { body: { result: "error", message: "Unknown method" } };
  };
}
