import { describe, expect, it } from "vitest";

import { translator } from "../messages";

const t = translator({
  hello: "Hallo {name}",
  items: "{count} Eintrag | {count} Einträge",
  three: "keiner | einer | {n} viele",
  pipe: "a | b",
});

describe("translator", () => {
  it("fills named values and leaves unknown ones", () => {
    expect(t("hello", { name: "Welt" })).toBe("Hallo Welt");
    expect(t("hello")).toBe("Hallo {name}");
    expect(t("missing")).toBe("missing");
  });

  it("picks the form by the count, as vue-i18n does, and fills count and n", () => {
    expect(t("items", {}, 1)).toBe("1 Eintrag");
    expect(t("items", {}, 0)).toBe("0 Einträge");
    expect(t("items", {}, 5)).toBe("5 Einträge");
    expect(t("three", {}, 0)).toBe("keiner");
    expect(t("three", {}, 1)).toBe("einer");
    expect(t("three", {}, 4)).toBe("4 viele");
  });

  it("keeps a bar when no count is given", () => {
    expect(t("pipe")).toBe("a | b");
  });

  it("lets a named value win over the count", () => {
    expect(t("items", { count: "7" }, 2)).toBe("7 Einträge");
  });
});
