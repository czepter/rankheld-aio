import { afterEach, describe, expect, it, vi } from "vitest";

import {
  lighthouseOf,
} from "../../../shared/utils/__helpers__/page-comparison";
import {
  comparison,
  mountSection,
  page,
} from "../../test/page-comparison-details";
import { findAll, isDisabled, textOf } from "../../test/mount";

afterEach(() => vi.unstubAllGlobals());

const lab = (over: Parameters<typeof lighthouseOf>[0]) => lighthouseOf(over);

describe("AppPageComparisonLighthouse", () => {
  it("shows the hint, the device switch and the measured values", async () => {
    const { text } = await mountSection("PageComparisonLighthouse", {
      cmp: comparison([
        page(0, { lighthouse: lab({ performance: 62, lcpSeconds: 3.9 }) }),
        page(1, { lighthouse: lab({ performance: 88, lcpSeconds: 1.8 }) }),
      ]),
    });
    expect(text()).toContain("Labor · Median aus 3 Läufen");
    expect(text()).toContain("Leistung");
    expect(text()).toContain("62");
    expect(text()).toContain("3,9 s");
    expect(text()).toContain("Largest Contentful Paint");
  });

  it("disables the device that was not measured", async () => {
    const { root } = await mountSection("PageComparisonLighthouse", {
      cmp: comparison([page(0), page(1)], {}, { device: "desktop" }),
    });
    const buttons = findAll(root, (node) => node.tag === "button");
    const byLabel = (label: string) =>
      buttons.find((button) => textOf(button) === label)!;
    expect(isDisabled(byLabel("Mobil"))).toBe(true);
    expect(isDisabled(byLabel("Desktop"))).toBe(false);
  });

  it("draws dashes and no hint when no page has lab data", async () => {
    const { text } = await mountSection("PageComparisonLighthouse", {
      cmp: comparison([page(0), page(1)]),
    });
    expect(text()).not.toContain("Labor");
    expect(text()).toContain("Leistung");
    expect(text()).toContain("–");
  });

  it("draws a dash for a page whose run failed", async () => {
    const { text } = await mountSection("PageComparisonLighthouse", {
      cmp: comparison([
        page(0, { lighthouse: lab({ performance: 62 }) }),
        page(1, { lighthouse: lab(null) }),
      ]),
    });
    expect(text()).toContain("62");
    expect(text()).toMatch(/Leistung.*62.*–/);
  });
});
