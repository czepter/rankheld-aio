export type SitemapStatus = "ok" | "warn" | "error";

export interface Sitemap {
  url: string;
  submitted: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
}

export const sitemaps: Sitemap[] = [
  {
    url: "/sitemap.xml",
    submitted: "2025-05-01",
    discovered: 142,
    indexed: 138,
    status: "ok",
  },
  {
    url: "/sitemap-blog.xml",
    submitted: "2025-05-01",
    discovered: 87,
    indexed: 71,
    status: "warn",
  },
  {
    url: "/sitemap-docs.xml",
    submitted: "2025-04-28",
    discovered: 34,
    indexed: 34,
    status: "ok",
  },
  {
    url: "/sitemap-products.xml",
    submitted: "2025-05-10",
    discovered: 23,
    indexed: 0,
    status: "error",
  },
];
