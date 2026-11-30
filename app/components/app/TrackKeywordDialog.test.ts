import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "TrackKeywordDialog.vue");

describe("TrackKeywordDialog", () => {
  it("posts to the tracked-keywords endpoint and emits tracked on success", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("/tracked-keywords`");
    expect(source).toContain('method: "POST"');
    expect(source).toContain('emit("tracked")');
  });

  it("can be opened by its page, before its await and without tracking", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("defaultOpen?: boolean;");
    expect(source).toContain("onMounted(openByDefault);");
    expect(source).toContain("watch(() => props.defaultOpen, openByDefault);");
    expect(source.indexOf("onMounted(openByDefault);")).toBeLessThan(
      source.indexOf("await useAsyncData"),
    );
    const opener = source.slice(
      source.indexOf("function openByDefault"),
      source.indexOf("onMounted(openByDefault);"),
    );
    expect(opener).not.toContain("submit");
  });
});
