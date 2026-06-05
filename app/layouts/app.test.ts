import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("app layout shell", () => {
  it("keeps page scrolling inside main so the sidebar stays fixed", () => {
    const layout = readFileSync("app/layouts/app.vue", "utf8");

    expect(layout).toContain('class="grid h-screen overflow-hidden"');
    expect(layout).toContain("overflow-y-auto");
  });
});
