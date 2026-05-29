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
    inp: 84,
    inpStatus: "good",
    cls: 0.04,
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
    lcp: 1.6,
    lcpStatus: "good",
    inp: 72,
    inpStatus: "good",
    cls: 0.02,
    clsStatus: "good",
  },
  {
    url: "/blog/core-web-vitals-2025",
    lcp: 3.8,
    lcpStatus: "poor",
    inp: 224,
    inpStatus: "needs-improvement",
    cls: 0.09,
    clsStatus: "good",
  },
  {
    url: "/docs/getting-started",
    lcp: 2.1,
    lcpStatus: "good",
    inp: 108,
    inpStatus: "good",
    cls: 0.06,
    clsStatus: "good",
  },
  {
    url: "/blog/keyword-research-guide",
    lcp: 4.2,
    lcpStatus: "poor",
    inp: 312,
    inpStatus: "poor",
    cls: 0.18,
    clsStatus: "needs-improvement",
  },
  {
    url: "/compare",
    lcp: 2.7,
    lcpStatus: "needs-improvement",
    inp: 136,
    inpStatus: "needs-improvement",
    cls: 0.03,
    clsStatus: "good",
  },
  {
    url: "/changelog",
    lcp: 1.9,
    lcpStatus: "good",
    inp: 88,
    inpStatus: "good",
    cls: 0.01,
    clsStatus: "good",
  },
  {
    url: "/docs/api-reference",
    lcp: 2.2,
    lcpStatus: "good",
    inp: 104,
    inpStatus: "good",
    cls: 0.05,
    clsStatus: "good",
  },
];
