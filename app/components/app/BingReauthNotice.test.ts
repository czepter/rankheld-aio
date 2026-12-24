import { describe, expect, it } from "vitest";
import { renderEnglish } from "../../test/english-screen";

const render = (since: string) =>
  renderEnglish(
    "app/components/app/BingReauthNotice.vue",
    {},
    { projectId: "p 1", since },
  );

describe("Bing reconnect notice", () => {
  it("names the day the access expired and links to the reconnect", async () => {
    const output = await render("2026-12-10T08:00:00Z");

    expect(output).toContain("Access to Bing expired on 10/12/2026.");
    expect(output).toContain(
      "/api/bing/oauth-start?projectCuid=p%201&returnTo=settings-bing&locale=en",
    );
    expect(output).toContain("Reconnect");
  });
});
