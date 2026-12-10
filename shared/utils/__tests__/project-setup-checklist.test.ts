import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  REQUIRED_SETUP_STEPS,
  SETUP_LINK_PATHS,
  SETUP_STEP_KEYS,
  buildSetupProgress,
  deriveSetupSteps,
  isChecklistVisible,
  isDismissalStale,
  normalizeDismissal,
  openRequiredSteps,
  setupDismissalPropertyKey,
  setupStepPath,
  type SetupFacts,
  type SetupStepKey,
} from "../project-setup-checklist";

const none: SetupFacts = {
  hasProperty: false,
  hasConnection: false,
  reauthRequired: false,
  hasSynced: false,
  hasSyncError: false,
  hasActiveKeyword: false,
  hasPages: false,
  hasOkSitemap: false,
  hasAnnotation: false,
};

const connected: SetupFacts = {
  ...none,
  hasProperty: true,
  hasConnection: true,
};

const everything: SetupFacts = {
  ...connected,
  hasSynced: true,
  hasActiveKeyword: true,
  hasPages: true,
  hasOkSitemap: true,
  hasAnnotation: true,
};

const state = (facts: SetupFacts, key: SetupStepKey) => {
  const step = deriveSetupSteps(facts).find((entry) => entry.key === key);
  return step ? { state: step.state, detail: step.detail } : undefined;
};

describe("deriveSetupSteps", () => {
  it("lists the five steps in display order", () => {
    expect(deriveSetupSteps(none).map((step) => step.key)).toEqual([
      "gscConnected",
      "gscFirstData",
      "serpKeyword",
      "pagesDiscovered",
      "firstAnnotation",
    ]);
  });

  it("requires exactly the two Search Console steps", () => {
    expect([...REQUIRED_SETUP_STEPS]).toEqual(["gscConnected", "gscFirstData"]);
    expect(
      deriveSetupSteps(none)
        .filter((step) => step.required)
        .map((step) => step.key),
    ).toEqual(["gscConnected", "gscFirstData"]);
  });

  it("starts a new project with step one open", () => {
    expect(state(none, "gscConnected")).toEqual({
      state: "todo",
      detail: null,
    });
    expect(state(none, "gscFirstData")).toEqual({
      state: "todo",
      detail: null,
    });
  });

  it("treats a property without a connection as not connected", () => {
    expect(state({ ...none, hasProperty: true }, "gscConnected")?.state).toBe(
      "todo",
    );
  });

  it("marks a revoked connection as attention with detail reauth", () => {
    expect(
      state({ ...connected, reauthRequired: true }, "gscConnected"),
    ).toEqual({ state: "attention", detail: "reauth" });
  });

  it("reports first data as running while the property has not synced", () => {
    expect(state(connected, "gscFirstData")).toEqual({
      state: "running",
      detail: null,
    });
  });

  it("derives first data from last_sync_at alone, without sync jobs", () => {
    expect(state({ ...connected, hasSynced: true }, "gscFirstData")).toEqual({
      state: "done",
      detail: null,
    });
  });

  it("flips first data to attention on an error of the project's property", () => {
    expect(state({ ...connected, hasSyncError: true }, "gscFirstData")).toEqual(
      { state: "attention", detail: "syncError" },
    );
  });

  it("keeps first data done when an error is recorded after a sync", () => {
    expect(
      state(
        { ...connected, hasSynced: true, hasSyncError: true },
        "gscFirstData",
      )?.state,
    ).toBe("done");
  });

  it("does not claim running while access is revoked", () => {
    expect(
      state({ ...connected, reauthRequired: true }, "gscFirstData")?.state,
    ).toBe("todo");
  });

  it("does not flip first data without a property, even with an error flag", () => {
    // The repository scopes the error flag to the project's own property, so
    // a stray error (e.g. Core Web Vitals) cannot reach this state. This pins
    // that the state logic does not rely on that alone.
    expect(state({ ...none, hasSyncError: true }, "gscFirstData")?.state).toBe(
      "todo",
    );
  });

  it("counts an active keyword for step three only", () => {
    expect(state(none, "serpKeyword")?.state).toBe("todo");
    expect(
      state({ ...none, hasActiveKeyword: true }, "serpKeyword")?.state,
    ).toBe("done");
  });

  it("accepts a successful sitemap as discovered pages", () => {
    expect(state({ ...none, hasOkSitemap: true }, "pagesDiscovered")).toEqual({
      state: "done",
      detail: null,
    });
  });

  it("accepts pages without a sitemap, with detail noSitemap", () => {
    expect(state({ ...none, hasPages: true }, "pagesDiscovered")).toEqual({
      state: "done",
      detail: "noSitemap",
    });
  });

  it("leaves pages open when nothing was found", () => {
    expect(state(none, "pagesDiscovered")?.state).toBe("todo");
  });

  it("derives the annotation step from an annotation", () => {
    expect(state(none, "firstAnnotation")?.state).toBe("todo");
    expect(
      state({ ...none, hasAnnotation: true }, "firstAnnotation")?.state,
    ).toBe("done");
  });
});

describe("normalizeDismissal", () => {
  it("accepts a well-formed value", () => {
    expect(
      normalizeDismissal({
        openRequired: ["gscConnected"],
        dismissedAt: "2026-11-10T10:00:00.000Z",
      }),
    ).toEqual({
      openRequired: ["gscConnected"],
      dismissedAt: "2026-11-10T10:00:00.000Z",
    });
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "yes"],
    ["a number", 1],
    ["an array", []],
    ["an empty object", {}],
    ["missing dismissedAt", { openRequired: [] }],
    ["missing openRequired", { dismissedAt: "2026-11-10T10:00:00.000Z" }],
    ["openRequired not an array", { openRequired: "x", dismissedAt: "d" }],
    ["dismissedAt not a string", { openRequired: [], dismissedAt: 5 }],
  ])("rejects %s", (_label, value) => {
    expect(normalizeDismissal(value)).toBeNull();
  });

  it("drops unknown and optional keys and duplicates", () => {
    expect(
      normalizeDismissal({
        openRequired: [
          "gscConnected",
          "gscConnected",
          "serpKeyword",
          "nonsense",
          7,
          null,
        ],
        dismissedAt: "d",
      })?.openRequired,
    ).toEqual(["gscConnected"]);
  });
});

describe("visibility", () => {
  const newProject = deriveSetupSteps(none);
  const allDone = deriveSetupSteps(everything);
  const dismissedAll = {
    openRequired: ["gscConnected", "gscFirstData"] as SetupStepKey[],
    dismissedAt: "2026-11-10T10:00:00.000Z",
  };

  it("hides the card when every step is done", () => {
    expect(isChecklistVisible(allDone, null)).toBe(false);
    expect(isChecklistVisible(allDone, dismissedAll)).toBe(false);
  });

  it("shows the card for a project that was never dismissed", () => {
    expect(isChecklistVisible(newProject, null)).toBe(true);
  });

  it("keeps a dismissed card hidden while the same steps are open", () => {
    expect(isChecklistVisible(newProject, dismissedAll)).toBe(false);
  });

  it("keeps it hidden when only an optional step is missing", () => {
    const steps = deriveSetupSteps({ ...connected, hasSynced: true });
    expect(openRequiredSteps(steps)).toEqual([]);
    expect(
      isChecklistVisible(steps, {
        openRequired: [],
        dismissedAt: "2026-11-10T10:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("shows a dismissed card again when a previously done required step regresses", () => {
    const steps = deriveSetupSteps({
      ...connected,
      reauthRequired: true,
      hasSynced: true,
    });
    expect(
      isChecklistVisible(steps, {
        openRequired: [],
        dismissedAt: "2026-11-10T10:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("shows the card without dismissal when only optional steps are open", () => {
    const steps = deriveSetupSteps({ ...connected, hasSynced: true });
    expect(isChecklistVisible(steps, null)).toBe(true);
  });
});

describe("isDismissalStale", () => {
  const dismissed = {
    openRequired: ["gscConnected", "gscFirstData"] as SetupStepKey[],
    dismissedAt: "2026-11-10T10:00:00.000Z",
  };

  it("is false without a dismissal", () => {
    expect(isDismissalStale(deriveSetupSteps(connected), null)).toBe(false);
  });

  it("is false while the recorded steps are still open", () => {
    expect(isDismissalStale(deriveSetupSteps(none), dismissed)).toBe(false);
  });

  it("is true once a recorded step has been completed", () => {
    expect(isDismissalStale(deriveSetupSteps(connected), dismissed)).toBe(true);
  });
});

describe("buildSetupProgress", () => {
  it("counts done steps and reports visibility", () => {
    const progress = buildSetupProgress(
      deriveSetupSteps({ ...connected, hasSynced: true, hasAnnotation: true }),
      null,
    );
    expect(progress.doneCount).toBe(3);
    expect(progress.totalCount).toBe(5);
    expect(progress.visible).toBe(true);
    expect(progress.dismissalStale).toBe(false);
  });

  it("is invisible when everything is done", () => {
    const progress = buildSetupProgress(deriveSetupSteps(everything), null);
    expect(progress.doneCount).toBe(5);
    expect(progress.visible).toBe(false);
  });
});

describe("links", () => {
  it("builds project-relative paths from the project id", () => {
    expect(setupStepPath("abc123", "gscConnected")).toBe(
      "/project/abc123/settings/search-console",
    );
    expect(setupStepPath("abc123", "gscFirstData")).toBe(
      "/project/abc123/settings/search-console",
    );
    expect(setupStepPath("abc123", "serpKeyword")).toBe(
      "/project/abc123/serp-tracking/keywords",
    );
    expect(setupStepPath("abc123", "pagesDiscovered")).toBe(
      "/project/abc123/onpage/sitemaps",
    );
  });

  it("has no link for the annotation step", () => {
    expect(setupStepPath("abc123", "firstAnnotation")).toBeNull();
  });

  it("never produces an absolute path outside /project/<id>", () => {
    for (const key of SETUP_STEP_KEYS) {
      const path = setupStepPath("abc123", key);
      if (path !== null) expect(path.startsWith("/project/abc123/")).toBe(true);
    }
  });

  it("only points at routes that exist as pages and in the project nav", () => {
    const pagesDir = fileURLToPath(
      new URL("../../../app/pages/project/[project]/", import.meta.url),
    );
    const nav = readFileSync(
      fileURLToPath(
        new URL("../../../app/composables/useAppNav.ts", import.meta.url),
      ),
      "utf8",
    );

    expect(SETUP_LINK_PATHS.length).toBeGreaterThan(0);
    for (const path of SETUP_LINK_PATHS) {
      const relative = path.replace(/^\//, "");
      const exists =
        existsSync(`${pagesDir}${relative}.vue`) ||
        existsSync(`${pagesDir}${relative}/index.vue`);
      expect(
        exists,
        `${path} has no page under app/pages/project/[project]`,
      ).toBe(true);
    }
    // Pages exist, but only nav-reachable ones are worth linking from here.
    expect(nav).toContain("/serp-tracking/keywords");
    expect(nav).toContain("/onpage/sitemaps");
    expect(nav).toContain("/settings");
  });
});

describe("storage key", () => {
  it("is per project", () => {
    expect(setupDismissalPropertyKey("abc")).toBe(
      "project-setup-checklist-dismissed:abc",
    );
    expect(setupDismissalPropertyKey("abc")).not.toBe(
      setupDismissalPropertyKey("abd"),
    );
  });
});
