/* What a screen may show of Analytics, as the project list says it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";

import { useAnalyticsAccess } from "./useAnalyticsAccess";
import type { ProjectSummary } from "./useProjectData";

afterEach(() => vi.unstubAllGlobals());

function access(analytics: ProjectSummary["analytics"]) {
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal("useRoute", () => ({ params: { project: "p" } }));
  vi.stubGlobal("useAsyncData", () => ({
    data: ref({ projects: [{ id: "p", name: "Shop", analytics }] }),
  }));
  vi.stubGlobal("computed", computed);
  const { visible, canConnect, connected } = useAnalyticsAccess();
  return {
    visible: visible.value,
    canConnect: canConnect.value,
    connected: connected.value,
  };
}

describe("useAnalyticsAccess", () => {
  it("reads the open project's access", () => {
    const existing = { visible: true, canConnect: false, connected: true };
    expect(access(existing)).toEqual(existing);
  });

  it("shows and offers nothing while the list says nothing", () => {
    expect(access(undefined)).toEqual({
      visible: false,
      canConnect: false,
      connected: false,
    });
  });
});
