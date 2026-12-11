import mjml2html from "mjml";
import { describe, expect, it } from "vitest";

import {
  auditCritical,
  auditCriticalSubject,
  type AuditCriticalProps,
} from "#server/emails/templates/auditCritical";

async function render(source: string) {
  const result = await mjml2html(source, { validationLevel: "strict" });
  expect(result.errors ?? []).toEqual([]);
  return result.html;
}

const props: AuditCriticalProps = {
  projectName: "meinshop.de",
  runDate: "11.12.2026",
  total: 4,
  link: "https://app.example/project/p/onpage/audit/r?tab=issues&severity=critical",
  checks: [
    {
      title: '<a href="https://evil.example">Serverfehler</a>',
      count: 3,
      link: "https://app.example/project/p/onpage/audit/r?check=server-error",
    },
    {
      title: "Titel fehlt",
      count: 1,
      link: "https://app.example/project/p/onpage/audit/r?check=missing-title",
    },
  ],
};

describe("auditCritical", () => {
  it.each(["de", "en"] as const)(
    "compiles in %s with every check, count and link",
    async (locale) => {
      const html = await render(auditCritical({ ...props, locale }));

      expect(html).toContain("Titel fehlt");
      expect(html).toContain("check=server-error");
      expect(html).toContain("check=missing-title");
      expect(html).toContain("severity=critical");
      expect(html).toContain("11.12.2026");
      expect(html).not.toContain('<a href="https://evil.example"');
      expect(html).not.toMatch(/\{\w+\}/);
    },
  );

  it("counts in the subject", () => {
    expect(auditCriticalSubject(props, "de")).toBe(
      "meinshop.de: 4 neue kritische Probleme",
    );
    expect(auditCriticalSubject({ ...props, total: 1 }, "en")).toBe(
      "meinshop.de: 1 new critical issue",
    );
  });
});
