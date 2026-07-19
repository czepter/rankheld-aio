import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageDetailSource = () =>
  readFileSync(
    resolve(import.meta.dirname, "project/[project]/search-console/pages/[slug].vue"),
    "utf8",
  );

describe("project page status history UI", () => {
  it("renders a compact status timeline instead of raw final URLs", () => {
    const source = pageDetailSource();

    expect(source).toContain("buildPageStatusTimeline");
    expect(source).toContain("statusTimeline");
    expect(source).toContain("Status-Verlauf");
    expect(source).toContain("entry.detail");
    expect(source).not.toContain("event.finalUrl");
  });
});
