import { describe, expect, it } from "vitest";

import {
  GSC_FILTER_REASON_BRAND_NAME_MISSING,
  GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY,
} from "../../shared/utils/gsc-filter-support";
import de from "../locales/de";
import en from "../locales/en";

describe("gscFilters namespace", () => {
  it("keeps de and en in step", () => {
    expect(Object.keys(de.gscFilters).sort()).toEqual(
      Object.keys(en.gscFilters).sort(),
    );
  });

  it("has a string for every reason key resolveFilterSupport can return", () => {
    for (const reasonKey of [
      GSC_FILTER_REASON_BRAND_NAME_MISSING,
      GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY,
    ]) {
      const key = reasonKey.replace(
        "gscFilters.",
        "",
      ) as keyof typeof de.gscFilters;
      expect(de.gscFilters[key], `de ${reasonKey}`).toBeTruthy();
      expect(en.gscFilters[key], `en ${reasonKey}`).toBeTruthy();
    }
  });
});
