export interface Page {
  url: string
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export const pages: Page[] = [
  { url: '/', clicks: 3240, impressions: 71000, ctr: 4.56, position: 6.2 },
  { url: '/blog/nuxt-seo-guide', clicks: 1820, impressions: 38400, ctr: 4.74, position: 7.9 },
  { url: '/features', clicks: 1240, impressions: 29100, ctr: 4.26, position: 9.1 },
  { url: '/pricing', clicks: 980, impressions: 18700, ctr: 5.24, position: 5.4 },
  { url: '/blog/core-web-vitals-2025', clicks: 870, impressions: 24300, ctr: 3.58, position: 12.3 },
  { url: '/docs/getting-started', clicks: 740, impressions: 16200, ctr: 4.57, position: 8.7 },
  { url: '/blog/keyword-research-guide', clicks: 620, impressions: 21400, ctr: 2.90, position: 14.8 },
  { url: '/compare', clicks: 560, impressions: 13900, ctr: 4.03, position: 10.5 },
  { url: '/blog/search-console-api', clicks: 490, impressions: 17800, ctr: 2.75, position: 16.1 },
  { url: '/changelog', clicks: 420, impressions: 9400, ctr: 4.47, position: 7.3 },
  { url: '/blog/lcp-optimization', clicks: 380, impressions: 14200, ctr: 2.68, position: 18.4 },
  { url: '/docs/api-reference', clicks: 340, impressions: 8100, ctr: 4.20, position: 9.8 },
  { url: '/blog/seo-audit-checklist', clicks: 310, impressions: 12600, ctr: 2.46, position: 19.7 },
  { url: '/integrations', clicks: 280, impressions: 7200, ctr: 3.89, position: 11.2 },
  { url: '/blog/rank-tracking-guide', clicks: 250, impressions: 10800, ctr: 2.31, position: 21.5 },
  { url: '/about', clicks: 220, impressions: 5400, ctr: 4.07, position: 8.3 },
  { url: '/blog/google-algorithm-updates', clicks: 190, impressions: 9100, ctr: 2.09, position: 23.2 },
  { url: '/docs/webhooks', clicks: 160, impressions: 3800, ctr: 4.21, position: 10.9 },
  { url: '/blog/click-through-rate', clicks: 140, impressions: 7300, ctr: 1.92, position: 24.8 },
  { url: '/blog/sitemap-best-practices', clicks: 120, impressions: 5900, ctr: 2.03, position: 22.1 },
  { url: '/terms', clicks: 90, impressions: 2100, ctr: 4.29, position: 7.6 },
  { url: '/privacy', clicks: 80, impressions: 1900, ctr: 4.21, position: 8.1 },
  { url: '/blog/structured-data-guide', clicks: 70, impressions: 4200, ctr: 1.67, position: 26.4 },
  { url: '/blog/pagespeed-insights', clicks: 55, impressions: 3600, ctr: 1.53, position: 28.3 },
  { url: '/contact', clicks: 40, impressions: 1200, ctr: 3.33, position: 11.4 },
]
