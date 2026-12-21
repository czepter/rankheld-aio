/* A viewer reads keyword and place as text: there is nothing to type into. */
import { describe, expect, it } from "vitest";

import * as auditText from "../../../shared/utils/audit-finding-text";
import * as detailFormat from "../../../shared/utils/detail-format";
import * as pageTarget from "../../../shared/utils/page-target";
import * as targetMatch from "../../../shared/utils/target-match";
import { LockedGate, mountScreen } from "../../test/analytics-screen";

const view = (target: unknown) =>
  mountScreen("app/components/app/PageWebsiteCheck.vue", {
    fetch: async (url) =>
      url.endsWith("/target") ? { target, suggestion: null } : { runs: [] },
    props: {
      projectId: "p1",
      pageId: "page-1",
      url: "https://example.com/a",
      baseUrl: "https://example.com",
      check: null,
      status: "ready",
    },
    components: { AppCapabilityGate: LockedGate },
    modules: {
      "~~/shared/utils/audit-finding-text": auditText,
      "~~/shared/utils/detail-format": detailFormat,
      "~~/shared/utils/page-target": pageTarget,
      "~~/shared/utils/target-match": targetMatch,
    },
  });

describe("keyword and place for a viewer", () => {
  it("shows the saved values as text", async () => {
    const screen = await view({ keyword: "Hochzeitsfotograf", place: null });

    expect(screen.text()).toContain("Hochzeitsfotograf");
    expect(screen.text()).toContain("Nicht hinterlegt");
    expect(screen.has("input")).toBe(false);
  });
});
