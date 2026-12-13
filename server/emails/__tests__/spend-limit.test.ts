import mjml2html from "mjml";
import { describe, expect, it } from "vitest";

import {
  spendLimit,
  spendLimitSubject,
  type SpendLimitProps,
} from "#server/emails/templates/spendLimit";

const base: SpendLimitProps = {
  scope: "project_month",
  threshold: 80,
  projectName: "meinshop.de",
  limitUsd: 10,
  usedUsd: 8.4,
  period: "2026-12",
  link: "https://aio.rankheld.de/admin/settings",
};

async function html(props: SpendLimitProps, locale: "de" | "en") {
  const result = await mjml2html(spendLimit({ ...props, locale }), {
    validationLevel: "strict",
  });
  expect(result.errors ?? []).toEqual([]);
  return result.html;
}

describe("spend limit mail", () => {
  it("compiles for every scope and level in both languages", async () => {
    for (const locale of ["de", "en"] as const) {
      for (const scope of [
        "project_month",
        "instance_day",
        "instance_month",
      ] as const) {
        for (const threshold of [80, 100] as const) {
          const out = await html({ ...base, scope, threshold }, locale);
          expect(out).toContain("10");
        }
      }
    }
  });

  it("names the project in the project subject and the percentage level", () => {
    expect(spendLimitSubject(base, "en")).toContain("meinshop.de");
    expect(spendLimitSubject({ ...base, threshold: 100 }, "en")).not.toBe(
      spendLimitSubject(base, "en"),
    );
  });

  it("escapes a project name", async () => {
    const out = await html({ ...base, projectName: "<b>x</b>" }, "en");
    expect(out).not.toContain("<b>x</b>");
  });
});
