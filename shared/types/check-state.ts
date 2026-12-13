/**
 * What one check said about one page in one run. `unchecked` means the check
 * could not be judged there, which is neither better nor worse than before.
 */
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
