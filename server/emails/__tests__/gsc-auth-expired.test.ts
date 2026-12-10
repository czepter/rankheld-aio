import { describe, expect, it } from "vitest";

import { gscAuthExpired } from "../templates/gscAuthExpired";

describe("gscAuthExpired email template", () => {
  it("renders the reconnect CTA and GSC context in German", () => {
    const mjml = gscAuthExpired({
      locale: "de",
      name: "Christian",
      projectName: "50mm freunde",
      propertyUrl: "sc-domain:50mm-freunde.de",
      googleAccountEmail: "christian@50mm-freunde.de",
      link: "https://aio.rankheld.de/project/proj_123/settings/search-console",
    });

    expect(mjml).toContain("Google Search Console neu verbinden");
    expect(mjml).toContain("50mm freunde");
    expect(mjml).toContain("sc-domain:50mm-freunde.de");
    expect(mjml).toContain("christian@50mm-freunde.de");
    expect(mjml).toContain(
      "https://aio.rankheld.de/project/proj_123/settings/search-console",
    );
  });
});
