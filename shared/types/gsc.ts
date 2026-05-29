export type GscLevel =
  | "daily"
  | "daily_query"
  | "daily_page"
  | "daily_query_page"
  | "daily_country"
  | "daily_query_country"
  | "daily_page_country";

export interface GscSite {
  siteUrl: string;
  permissionLevel:
    | "siteOwner"
    | "siteFullUser"
    | "siteRestrictedUser"
    | "siteUnverifiedUser";
  isOwner?: boolean;
}

export interface GscPropertyPickerPayload {
  sites: GscSite[];
  csrfToken: string;
}

export interface GscQueryRow {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscQueryResponse {
  rows?: GscQueryRow[];
}
