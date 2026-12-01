import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import de from "../../i18n/locales/de";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, "..", path), "utf8");

describe("project page status history UI", () => {
  it("renders a compact status timeline instead of raw final URLs", () => {
    const source = read("components/app/PageDetailStatusHistory.vue");

    expect(source).toContain("buildPageStatusTimeline");
    expect(source).toContain("statusTimeline");
    expect(source).toContain("detail.page.history.title");
    expect(de.detail.page.history.title).toBe("Status-Verlauf");
    expect(source).toContain("entry.detail");
    expect(source).toContain("entry.hiddenLabel");
    expect(source).not.toContain("event.finalUrl");
    expect(read("pages/project/[project]/onpage/pages/[slug].vue")).toContain(
      "<AppPageDetailStatusHistory",
    );
  });
});

describe("project page detail heading", () => {
  const source = read("pages/project/[project]/onpage/pages/[slug].vue");

  it("says not found only when the page is missing", () => {
    expect(source).toMatch(
      /state\.value === "notfound"\s*\? "detail\.page\.notFoundTitle"\s*: "detail\.page\.title"/,
    );
    expect(source.match(/detail\.page\.notFoundTitle/g)).toHaveLength(1);
    expect(de.detail.page.title).toBe("Seite");
  });
});
