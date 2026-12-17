import type { CheckState } from "./check-state";
import type { LighthouseDevice } from "./lighthouse";

/** What the panels of Striking Distance know about one page beyond its search numbers. */
export type PageFacts = {
  /** The page as the project lists it; `null` when the project does not know the URL. */
  page: { cuid: string; url: string } | null;
  /** The last audit's view of the page; `null` when it did not check it. */
  onpage: {
    startedAt: string | null;
    title: string | null;
    metaDescription: string | null;
    /** The first H1, when the audit stored headings. */
    h1: string | null;
    checked: number;
    /** Checks that are red or yellow, red first. */
    open: { checkId: string; state: CheckState }[];
  } | null;
  /** Lab numbers of the latest successful run per device; a device without a run is absent. */
  lighthouse: {
    device: LighthouseDevice;
    capturedAt: string;
    performance: number | null;
    lcp: number | null;
    cls: number | null;
    tbt: number | null;
    lcpRating: "good" | "needs-improvement" | "poor" | null;
    clsRating: "good" | "needs-improvement" | "poor" | null;
  }[];
  googleIndex: {
    checkedAt: string;
    indexed: boolean | null;
    coverageState: string | null;
    lastCrawlTime: string | null;
  } | null;
  /** Tracked keywords whose ranking page this is. */
  keywords: {
    id: string;
    keyword: string;
    position: number | null;
    /** Signed for improvement. */
    change: number | null;
  }[];
};
