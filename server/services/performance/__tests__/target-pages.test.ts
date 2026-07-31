import { describe, expect, it } from "vitest";

import {
  computeKeywordTargetStatus,
  isTargetPageRow,
} from "#server/services/performance/target-pages";

const target = { id: "page_target", url: "https://example.com/target/" };

describe("keyword target page status", () => {
  it("returns unset when no target page is stored", () => {
    expect(
      computeKeywordTargetStatus(null, [
        { id: "page_a", url: "https://example.com/a/", position: 1.5 },
      ]),
    ).toBe("unset");
  });

  it("returns ok when the target page is the best ranking page", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: "page_target", url: "https://example.com/target/", position: 2 },
        { id: "page_other", url: "https://example.com/other/", position: 8 },
      ]),
    ).toBe("ok");
  });

  it("returns mismatch when another page ranks better than the target page", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: "page_other", url: "https://example.com/other/", position: 1 },
        { id: "page_target", url: "https://example.com/target/", position: 4 },
      ]),
    ).toBe("mismatch");
  });

  it("returns mismatch when the target page does not rank", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: "page_other", url: "https://example.com/other/", position: 1 },
      ]),
    ).toBe("mismatch");
  });

  it("returns mismatch when the target page has no finite ranking position", () => {
    expect(
      computeKeywordTargetStatus(target, [
        { id: target.id, url: target.url, position: null },
      ]),
    ).toBe("mismatch");
  });

  it("matches rows by page id first and URL fallback", () => {
    expect(
      isTargetPageRow(
        { id: "page_target", url: "https://example.com/target/" },
        target,
      ),
    ).toBe(true);
    expect(
      isTargetPageRow(
        { id: null, url: "https://example.com/target/" },
        { id: null, url: "https://example.com/target/" },
      ),
    ).toBe(true);
  });

  it("matches trailing-slash URL variants when page ids differ", () => {
    expect(
      isTargetPageRow(
        { id: "page_slashless", url: "https://example.com/target" },
        { id: "page_with_slash", url: "https://example.com/target/" },
      ),
    ).toBe(true);
  });

  it("preserves path case when matching fallback URLs", () => {
    expect(
      isTargetPageRow(
        { id: null, url: "https://example.com/Foo/" },
        { id: null, url: "https://example.com/foo/" },
      ),
    ).toBe(false);
  });
});
