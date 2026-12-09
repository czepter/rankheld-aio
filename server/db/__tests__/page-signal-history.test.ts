import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { pages, pageStateEvents } from "#server/db/schema.postgres";

/**
 * Every signal a page check reads and keeps as the page's current state must
 * also be kept per check, so that each topic has a history. A column added to
 * `pages` without its twin in `page_state_events` fails here.
 *
 * Columns of `pages` that are not check signals are listed with the reason.
 * Adding to this list is the deliberate way to say "this is not a signal".
 */
const NOT_A_CHECK_SIGNAL: Record<string, string> = {
  id: "identity",
  cuid: "identity",
  projectId: "identity",
  url: "identity",
  firstSeenDate: "when the URL was discovered, kept on the page",
  lastSeenDate: "when the URL was last discovered",
  createdAt: "row bookkeeping",
  updatedAt: "row bookkeeping",
  lastStatusCheckAt:
    "the time of the latest check; each event row has its own captured_at",
  signalsCheckedAt:
    "the time signals were last read; each event row has its own captured_at",
  renderingMode:
    "set by the rendering-detect job for the project, never by a page check; its history is project_rendering_events",
};

describe("page signal history", () => {
  const pageColumns = Object.keys(getTableColumns(pages));
  const eventColumns = new Set(Object.keys(getTableColumns(pageStateEvents)));

  it("keeps every signal column of pages per check in page_state_events", () => {
    const missing = pageColumns.filter(
      (name) => !(name in NOT_A_CHECK_SIGNAL) && !eventColumns.has(name),
    );
    expect(
      missing,
      `pages has signal columns that page_state_events lacks: ${missing.join(", ")}. ` +
        "Add them to page_state_events (a migration, and the writer in the " +
        "page-status-check processor) or, if they are not check signals, list " +
        "them in NOT_A_CHECK_SIGNAL with the reason.",
    ).toEqual([]);
  });

  it("lists only columns that pages has", () => {
    const stale = Object.keys(NOT_A_CHECK_SIGNAL).filter(
      (name) => !pageColumns.includes(name),
    );
    expect(stale).toEqual([]);
  });

  it("does not let a signal hide in the list of exceptions", () => {
    // The exceptions are few; a long list would mean the rule is being dodged.
    expect(Object.keys(NOT_A_CHECK_SIGNAL).length).toBeLessThanOrEqual(12);
  });
});
