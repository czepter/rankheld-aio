export interface Project {
  id: string;
  name: string;
  domain: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  avgCtr: number;
  verifiedAt: string;
}

export const projects: Project[] = [
  {
    id: "rankheld-com",
    name: "rankheld.com",
    domain: "https://rankheld.com",
    clicks: 12430,
    impressions: 284000,
    avgPosition: 14.2,
    avgCtr: 4.37,
    verifiedAt: "2025-03-01",
  },
  {
    id: "blog-rankheld-com",
    name: "blog.rankheld.com",
    domain: "https://blog.rankheld.com",
    clicks: 3840,
    impressions: 98200,
    avgPosition: 22.7,
    avgCtr: 3.91,
    verifiedAt: "2025-04-15",
  },
  {
    id: "docs-rankheld-com",
    name: "docs.rankheld.com",
    domain: "https://docs.rankheld.com",
    clicks: 920,
    impressions: 31400,
    avgPosition: 9.4,
    avgCtr: 2.93,
    verifiedAt: "2025-05-02",
  },
  {
    id: "app-rankheld-com",
    name: "app.rankheld.com",
    domain: "https://app.rankheld.com",
    clicks: 540,
    impressions: 12600,
    avgPosition: 6.1,
    avgCtr: 4.28,
    verifiedAt: "2025-05-10",
  },
];
