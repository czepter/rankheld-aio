/**
 * Everything that names a Matomo Reporting API method, parameter or metric.
 *
 * UNVERIFIED: written from Matomo's public API documentation and source code,
 * not confirmed against a live installation. Open in particular:
 * - `entry_nb_uniq_visitors` and `nb_uniq_visitors` for single days (an
 *   installation can switch unique visitors off; the sync then fails);
 * - conversions and revenue per entry page are not read: the source code has
 *   `nb_conversions_entry` / `revenue_entry`, but which request returns them
 *   is not confirmed, so both are stored as null per landing page;
 * - a day with visits and an empty `Goals.get` entry is read as 0 conversions;
 * - a report for a range is keyed by every day of it and nothing else; a day
 *   without data is `[]`, null or an empty record. Any other shape fails the
 *   sync instead of being read as no visits;
 * - the "Others" row is recognised by `is_summary`, or by having no URL and a
 *   label ending in "Others" (asked for in English);
 * - revenue is what goals report; shop orders are not asked for separately.
 */

export const MATOMO_METHODS = {
  sites: "SitesManager.getSitesWithAtLeastViewAccess",
  site: "SitesManager.getSiteFromId",
  visits: "VisitsSummary.get",
  goals: "Goals.get",
  entryPages: "Actions.getEntryPageUrls",
} as const;

export const MATOMO_ORGANIC_SEGMENT = "referrerType==search";

export const MATOMO_DAY_METRICS = {
  visits: "nb_visits",
  visitors: "nb_uniq_visitors",
  bounces: "bounce_count",
  conversions: "nb_conversions",
  revenue: "revenue",
} as const;

export const MATOMO_ENTRY_METRICS = {
  visits: "entry_nb_visits",
  visitors: "entry_nb_uniq_visitors",
  bounces: "entry_bounce_count",
} as const;

/**
 * Entry pages are asked for this many days at a time, so that an answer stays
 * well under the size cap: an installation keeps 500 rows a day.
 */
export const MATOMO_ENTRY_DAYS_PER_REQUEST = 7;
