export type CwvStatus = "good" | "needs-improvement" | "poor";

export interface CwvEntry {
  url: string;
  lcp: number;
  lcpStatus: CwvStatus;
  inp: number;
  inpStatus: CwvStatus;
  cls: number;
  clsStatus: CwvStatus;
}

export const cwvData: CwvEntry[] = [
  {
    url: "/",
    lcp: 1.8,
    lcpStatus: "good",
    inp: 115,
    inpStatus: "good",
    cls: 0.08,
    clsStatus: "good",
  },
  {
    url: "/blog/nuxt-seo-guide",
    lcp: 2.4,
    lcpStatus: "good",
    inp: 148,
    inpStatus: "needs-improvement",
    cls: 0.07,
    clsStatus: "good",
  },
  {
    url: "/features",
    lcp: 2.9,
    lcpStatus: "needs-improvement",
    inp: 96,
    inpStatus: "good",
    cls: 0.12,
    clsStatus: "needs-improvement",
  },
  {
    url: "/pricing",
    lcp: 1.4,
    lcpStatus: "good",
    inp: 98,
    inpStatus: "good",
    cls: 0.02,
    clsStatus: "good",
  },
  {
    url: "/blog/core-web-vitals-2025",
    lcp: 2.6,
    lcpStatus: "poor",
    inp: 191,
    inpStatus: "needs-improvement",
    cls: 0.17,
    clsStatus: "good",
  },
  {
    url: "/docs/getting-started",
    lcp: 1.9,
    lcpStatus: "good",
    inp: 126,
    inpStatus: "good",
    cls: 0.12,
    clsStatus: "good",
  },
  {
    url: "/blog/keyword-research-guide",
    lcp: 2.9,
    lcpStatus: "poor",
    inp: 212,
    inpStatus: "poor",
    cls: 0.22,
    clsStatus: "needs-improvement",
  },
  {
    url: "/compare",
    lcp: 1.7,
    lcpStatus: "needs-improvement",
    inp: 120,
    inpStatus: "needs-improvement",
    cls: 0.16,
    clsStatus: "good",
  },
  {
    url: "/changelog",
    lcp: 1.8,
    lcpStatus: "good",
    inp: 109,
    inpStatus: "good",
    cls: 0.2,
    clsStatus: "good",
  },
  {
    url: "/docs/api-reference",
    lcp: 1.7,
    lcpStatus: "good",
    inp: 103,
    inpStatus: "good",
    cls: 0.17,
    clsStatus: "good",
  },
];
