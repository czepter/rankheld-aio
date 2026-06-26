import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("app layout shell", () => {
  it("keeps page scrolling inside main so the sidebar stays fixed", () => {
    const layout = readFileSync("app/layouts/app.vue", "utf8");

    expect(layout).toContain('class="grid h-screen overflow-hidden"');
    expect(layout).toContain("overflow-y-auto");
  });

  it("places the project last update label above the bottom settings divider", () => {
    const sidebar = readFileSync("app/components/app/AppSidebar.vue", "utf8");
    const labelIndex = sidebar.indexOf("lastUpdatedText");
    const dividerIndex = sidebar.indexOf("<!-- Divider + bottom nav -->");

    expect(labelIndex).toBeGreaterThanOrEqual(0);
    expect(dividerIndex).toBeGreaterThanOrEqual(0);
    expect(labelIndex).toBeLessThan(dividerIndex);
    expect(sidebar).toContain("formatProjectLastUpdatedText");
  });
});
