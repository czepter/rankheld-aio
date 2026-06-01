export interface Project {
  id: string;
  name: string;
  domain: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  avgCtr: number;
  verifiedAt: string;
  propertyType?: string;
  status?: "verified" | "pending";
  actionLabel?: string;
}

export const projects: Project[] = [
  {
    id: "rankheld-com",
    name: "50mm-freunde.de",
    domain: "https://www.50mm-freunde.de/",
    clicks: 12450,
    impressions: 284300,
    avgPosition: 18.3,
    avgCtr: 4.4,
    verifiedAt: "Heute, 03:42",
    propertyType: "Domain",
    status: "verified",
    actionLabel: "Öffnen",
  },
  {
    id: "blog-rankheld-com",
    name: "blog.50mm-freunde.de",
    domain: "https://blog.50mm-freunde.de/",
    clicks: 0,
    impressions: 0,
    avgPosition: 0,
    avgCtr: 0,
    verifiedAt: "—",
    propertyType: "URL-Präfix",
    status: "pending",
    actionLabel: "Verifizieren",
  },
];
