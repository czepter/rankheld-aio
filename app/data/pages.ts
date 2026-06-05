export interface Page {
  title?: string;
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  change?: number;
}

const pagesWithoutChange: Omit<Page, "change">[] = [
  {
    title: "50mm Objektiv Test & Vergleich",
    url: "/objektive/50mm-test/",
    clicks: 2847,
    impressions: 38400,
    ctr: 7.4,
    position: 1.9,
  },
  {
    title: "Portraitfotografie Tipps für Einsteiger",
    url: "/tipps/portrait-fotografie/",
    clicks: 1623,
    impressions: 42200,
    ctr: 3.8,
    position: 5.1,
  },
  {
    title: "Sigma 50mm Art im Test",
    url: "/objektive/sigma-50mm-art/",
    clicks: 1412,
    impressions: 18600,
    ctr: 7.6,
    position: 1.7,
  },
  {
    title: "Canon 50mm 1.4 USM Erfahrungsbericht",
    url: "/objektive/canon-50mm-1-4/",
    clicks: 1198,
    impressions: 15800,
    ctr: 7.6,
    position: 1.8,
  },
  {
    title: "Sigma vs Canon 50mm: Der große Vergleich",
    url: "/vergleich/sigma-vs-canon-50mm/",
    clicks: 987,
    impressions: 14200,
    ctr: 6.9,
    position: 2.2,
  },
  {
    title: "Bokeh richtig einstellen",
    url: "/tipps/bokeh-einstellungen/",
    clicks: 876,
    impressions: 26100,
    ctr: 3.4,
    position: 6.3,
  },
  {
    title: "Startseite",
    url: "/",
    clicks: 843,
    impressions: 9200,
    ctr: 9.2,
    position: 1.4,
  },
  {
    title: "Nikon 50mm 1.8G - Alles was du wissen musst",
    url: "/objektive/nikon-50mm-1-8g/",
    clicks: 798,
    impressions: 12400,
    ctr: 6.4,
    position: 2.6,
  },
  {
    url: "/blog/search-console-api",
    clicks: 490,
    impressions: 17800,
    ctr: 2.75,
    position: 16.1,
  },
  {
    url: "/changelog",
    clicks: 420,
    impressions: 9400,
    ctr: 4.47,
    position: 7.3,
  },
  {
    url: "/blog/lcp-optimization",
    clicks: 380,
    impressions: 14200,
    ctr: 2.68,
    position: 18.4,
  },
  {
    url: "/docs/api-reference",
    clicks: 340,
    impressions: 8100,
    ctr: 4.2,
    position: 9.8,
  },
  {
    url: "/blog/seo-audit-checklist",
    clicks: 310,
    impressions: 12600,
    ctr: 2.46,
    position: 19.7,
  },
  {
    url: "/integrations",
    clicks: 280,
    impressions: 7200,
    ctr: 3.89,
    position: 11.2,
  },
  {
    url: "/blog/rank-tracking-guide",
    clicks: 250,
    impressions: 10800,
    ctr: 2.31,
    position: 21.5,
  },
  { url: "/about", clicks: 220, impressions: 5400, ctr: 4.07, position: 8.3 },
  {
    url: "/blog/google-algorithm-updates",
    clicks: 190,
    impressions: 9100,
    ctr: 2.09,
    position: 23.2,
  },
  {
    url: "/docs/webhooks",
    clicks: 160,
    impressions: 3800,
    ctr: 4.21,
    position: 10.9,
  },
  {
    url: "/blog/click-through-rate",
    clicks: 140,
    impressions: 7300,
    ctr: 1.92,
    position: 24.8,
  },
  {
    url: "/blog/sitemap-best-practices",
    clicks: 120,
    impressions: 5900,
    ctr: 2.03,
    position: 22.1,
  },
  { url: "/terms", clicks: 90, impressions: 2100, ctr: 4.29, position: 7.6 },
  { url: "/privacy", clicks: 80, impressions: 1900, ctr: 4.21, position: 8.1 },
  {
    url: "/blog/structured-data-guide",
    clicks: 70,
    impressions: 4200,
    ctr: 1.67,
    position: 26.4,
  },
  {
    url: "/blog/pagespeed-insights",
    clicks: 55,
    impressions: 3600,
    ctr: 1.53,
    position: 28.3,
  },
  { url: "/contact", clicks: 40, impressions: 1200, ctr: 3.33, position: 11.4 },
];

export const pages: Page[] = pagesWithoutChange.map((page, index) => ({
  ...page,
  change: Math.round(((index * 11) % 41) - 20),
}));
