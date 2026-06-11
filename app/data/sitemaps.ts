export type SitemapStatus = "ok" | "warn" | "error";

export interface Sitemap {
  cuid?: string;
  url: string;
  submitted: string;
  lastRead?: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
}

export const sitemaps: Sitemap[] = [
  {
    url: "/sitemap_index.xml",
    submitted: "12. März 2025",
    lastRead: "Heute, 03:42",
    discovered: 5847,
    indexed: 5847,
    status: "ok",
  },
  {
    url: "/sitemap-posts.xml",
    submitted: "8. Jan. 2025",
    lastRead: "Gestern, 22:10",
    discovered: 5234,
    indexed: 5234,
    status: "ok",
  },
  {
    url: "/sitemap-categories.xml",
    submitted: "8. Jan. 2025",
    lastRead: "Gestern, 22:11",
    discovered: 89,
    indexed: 71,
    status: "warn",
  },
  {
    url: "/sitemap-pages.xml",
    submitted: "8. Jan. 2025",
    lastRead: "Gestern, 22:11",
    discovered: 24,
    indexed: 0,
    status: "warn",
  },
];
