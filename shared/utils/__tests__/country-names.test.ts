import { describe, expect, it } from "vitest";

import { countryAlpha2, countryName } from "../country-names";

describe("country names", () => {
  it("maps Search Console codes to alpha-2", () => {
    expect(countryAlpha2("deu")).toBe("DE");
    expect(countryAlpha2("USA")).toBe("US");
    expect(countryAlpha2("xkk")).toBe("XK");
    expect(countryAlpha2("zzz")).toBeNull();
  });

  it("names a country in both languages", () => {
    expect(countryName("deu", "de")).toBe("Deutschland");
    expect(countryName("deu", "en")).toBe("Germany");
    expect(countryName("aut", "de")).toBe("Österreich");
    expect(countryName("che", "en")).toBe("Switzerland");
  });

  it("falls back to the upper-cased code for an unknown one", () => {
    expect(countryName("zzz", "en")).toBe("ZZZ");
  });
});
