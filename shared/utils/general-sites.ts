import { AGGREGATOR_DOMAIN_BLOCKLIST } from "./aggregator-domain-blocklist";

/** Sites that rank for almost everything and are not competitors: marked, not removed. */
export const GENERAL_SITE_DOMAINS: readonly string[] = [
  ...AGGREGATOR_DOMAIN_BLOCKLIST,
  "reddit.com",
  "quora.com",
  "medium.com",
  "wikihow.com",
  "gutefrage.net",
  "tiktok.com",
  "booking.com",
  "idealo.de",
  "check24.de",
  "trustpilot.com",
  "github.com",
  "stackoverflow.com",
];

/** Names that count on every country domain: `google.de`, `ebay.co.uk`, `amazon.fr`. */
export const GENERAL_SITE_NAMES: readonly string[] = [
  "google",
  "ebay",
  "amazon",
  "youtube",
  "wikipedia",
  "facebook",
];
