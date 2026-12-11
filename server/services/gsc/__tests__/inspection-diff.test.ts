import { describe, expect, it } from "vitest";

import {
  diffInspection,
  type InspectionReadingFields,
} from "../inspection-diff";

const reading = (
  extra: Partial<InspectionReadingFields> = {},
): InspectionReadingFields => ({
  verdict: "PASS",
  coverageState: "Submitted and indexed",
  indexingState: "INDEXING_ALLOWED",
  robotsTxtState: "ALLOWED",
  pageFetchState: "SUCCESSFUL",
  googleCanonical: "https://example.com/a",
  userCanonical: "https://example.com/a",
  ...extra,
});

describe("diffInspection", () => {
  it("is empty for a first inspection", () => {
    expect(diffInspection(null, reading())).toEqual([]);
  });

  it("is empty when nothing differs", () => {
    expect(diffInspection(reading(), reading())).toEqual([]);
  });

  it("names a changed coverage state", () => {
    expect(
      diffInspection(
        reading(),
        reading({ coverageState: "Crawled - currently not indexed" }),
      ),
    ).toEqual(["coverage_state"]);
  });

  it("names every changed reading in a fixed order", () => {
    expect(
      diffInspection(
        reading(),
        reading({
          verdict: "FAIL",
          indexingState: "BLOCKED_BY_META_TAG",
          robotsTxtState: "DISALLOWED",
          pageFetchState: "SOFT_404",
          googleCanonical: "https://example.com/b",
          userCanonical: null,
        }),
      ),
    ).toEqual([
      "verdict",
      "indexing_state",
      "robots_txt_state",
      "page_fetch_state",
      "google_canonical",
      "user_canonical",
    ]);
  });

  it("counts a reading that appears or disappears as a change", () => {
    expect(
      diffInspection(
        reading({ googleCanonical: null }),
        reading({ googleCanonical: "https://example.com/a" }),
      ),
    ).toEqual(["google_canonical"]);
  });
});
