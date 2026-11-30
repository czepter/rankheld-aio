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
