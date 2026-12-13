/**
 * What one check said about one page in one run. `unchecked` means the check
 * could not be judged there, which is neither better nor worse than before.
 */
import type {
  PageTargetSuggestion,
  PageTargetValue,
} from "../utils/page-target";

export type CheckState = "green" | "yellow" | "red" | "unchecked";

export type RecordedRunRef = { runId: string; startedAt: string | null };

export type PageStates = {
  url: string;
  /** The worst state over all checks. */
  light: CheckState;
  states: Record<string, CheckState>;
};

export type WebsiteCheckStates = {
  /** `null` until an audit recorded states. */
  run: RecordedRunRef | null;
  pages: PageStates[];
};

export type PageHistory = {
  url: string;
  runs: (RecordedRunRef & PageStates)[];
};

export type CheckHistory = {
  checkId: string;
  runs: (RecordedRunRef & Record<CheckState, number>)[];
};

export type WebsiteCheckPage = {
  url: string;
  runId: string;
  startedAt: string | null;
  title: string | null;
  metaDescription: string | null;
  target: { keyword: string; place: string | null } | null;
  /** H1 to H3 in page order; `null` where they are not stored (any more). */
  headings:
    | {
        level: number;
        text: string;
        namesKeyword: boolean;
        namesPlace: boolean;
      }[]
    | null;
  checks: {
    checkId: string;
    state: CheckState;
    value: Record<string, unknown> | null;
  }[];
};

export type WebsiteCheckListItem = {
  url: string;
  /** `null`: the audit reached an address the project does not list as a page. */
  pageId: string | null;
  light: CheckState;
  target: PageTargetValue | null;
  suggestion: PageTargetSuggestion | null;
  /** Checks that are not green, red ones first. */
  open: string[];
  /** The light over the last runs that reached the page, oldest first. */
  history: CheckState[];
};

export type WebsiteCheckList = {
  /** `null` until an audit recorded states. */
  run: RecordedRunRef | null;
  counts: { pages: number; red: number; yellow: number; green: number };
  pages: WebsiteCheckListItem[];
};
