import mjml2html from "mjml";
import { describe, expect, it } from "vitest";

import { bingAuthExpired } from "../templates/bingAuthExpired";

describe("bingAuthExpired email template", () => {
  const props = {
    name: "Christian",
    projectName: "50mm freunde",
    siteUrl: "https://50mm-freunde.de/",
    accountEmail: "christian@50mm-freunde.de",
    link: "https://aio.rankheld.de/project/proj_123/settings/search-console?source=bing",
  };

  it("renders the reconnect CTA and Bing context in German", () => {
    const mjml = bingAuthExpired({ locale: "de", ...props });

    expect(mjml).toContain("Bing neu verbinden");
    expect(mjml).toContain("50mm freunde");
    expect(mjml).toContain("https://50mm-freunde.de/");
    expect(mjml).toContain("christian@50mm-freunde.de");
    expect(mjml).toContain(props.link);
  });

  it("renders in English", () => {
    expect(bingAuthExpired({ locale: "en", ...props })).toContain(
      "Reconnect Bing",
    );
  });

  it("escapes what the user typed", async () => {
    const evil = '<a href="https://evil.example">x</a></mj-text>';
    const html = (
      await mjml2html(
        bingAuthExpired({
          locale: "de",
          name: evil,
          projectName: evil,
          siteUrl: evil,
          accountEmail: evil,
          link: props.link,
        }),
        { validationLevel: "soft" },
      )
    ).html;
    expect(html).toContain("&lt;a href=");
    expect(html).not.toContain('<a href="https://evil.example"');
  });
});
