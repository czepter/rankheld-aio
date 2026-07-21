import { describe, expect, it } from "vitest";
import de from "../locales/de";
import en from "../locales/en";

describe("admin.dataforseo i18n namespace", () => {
  it("has parallel keys in de and en", () => {
    expect(de.admin.dataforseo).toBeDefined();
    expect(en.admin.dataforseo).toBeDefined();
    expect(Object.keys(de.admin.dataforseo).sort()).toEqual(
      Object.keys(en.admin.dataforseo).sort(),
    );
    expect(Object.keys(de.admin.dataforseo.cols).sort()).toEqual(
      Object.keys(en.admin.dataforseo.cols).sort(),
    );
  });
});
