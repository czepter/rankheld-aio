import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("app layout shell", () => {
  it("keeps page scrolling inside main so the sidebar stays fixed", () => {
    const layout = readFileSync("app/layouts/app.vue", "utf8");

    expect(layout).toContain('class="grid h-screen overflow-hidden"');
    expect(layout).toContain("overflow-y-auto");
  });

  it("keeps the project last update label in the sidebar footer", () => {
    const sidebar = readFileSync("app/components/app/AppSidebar.vue", "utf8");
    const template = sidebar.slice(sidebar.indexOf("<template>"));
    const bottomNavIndex = template.indexOf('v-for="item in bottomNav"');
    const labelIndex = template.indexOf("{{ lastUpdatedText }}");

    expect(bottomNavIndex).toBeGreaterThanOrEqual(0);
    expect(labelIndex).toBeGreaterThanOrEqual(0);
    // The note reads as a footnote under the settings links, not above them.
    expect(labelIndex).toBeGreaterThan(bottomNavIndex);
    expect(sidebar).toContain("formatProjectLastUpdatedText");
  });
});
