import { describe, expect, it } from "vitest";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";
import * as limits from "../../../shared/utils/audit-limits";

async function render(checkId: string, value: Record<string, unknown>) {
  const Value = await loadSfc("app/components/app/AuditFindingValue.vue", {
    modules: {
      "~/utils/audit-model": { statusTone: () => "neutral" },
      "~/utils/prototype-format": {
        displayProjectRelativeUrl: (url: string) => url,
      },
      "~~/shared/utils/audit-finding-text": {
        findingValueText: () => "plain",
      },
      "~~/shared/utils/audit-limits": limits,
    },
    globals: {
      computed: vue.computed,
      useI18n: () => ({ t: (key: string) => key }),
    },
    render: true,
  });
  const app = vue.createSSRApp(Value, {
    checkId,
    value,
    startUrl: "https://example.com",
  });
  app.config.globalProperties.$t = ((
    key: string,
    params: Record<string, unknown> = {},
  ) => `${key} ${JSON.stringify(params)}`) as never;
  return renderToString(app);
}

describe("AuditFindingValue", () => {
  it("shows a too long title with the part a search result cuts", async () => {
    const title = `${"a".repeat(60)}${"b".repeat(20)}`;
    const html = await render("title-too-long", { title, length: 80 });

    expect(html).toContain(`„${"a".repeat(60)}`);
    expect(html).toContain(
      `<span class="text-fg-3 line-through">${"b".repeat(20)}</span>`,
    );
    expect(html).toContain("{&quot;length&quot;:80,&quot;over&quot;:20}");
  });

  it("cuts a meta description at its own limit", async () => {
    const description = "x".repeat(170);
    const html = await render("meta-description-too-long", {
      description,
      length: 170,
    });

    expect(html).toContain("{&quot;length&quot;:170,&quot;over&quot;:10}");
  });

  it("falls back to the plain text for a finding saved without the text", async () => {
    const html = await render("title-too-long", { length: 80 });

    expect(html).toContain("plain");
    expect(html).not.toContain("line-through");
  });
});
