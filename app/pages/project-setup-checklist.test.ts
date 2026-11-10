import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const page = read("./project/[project]/index.vue");
const card = read("../components/app/ProjectSetupChecklist.vue");
const live = read("../components/app/ProjectSetupChecklistLive.vue");
const chart = read("../components/app/PrototypeTrendChart.vue");

describe("project dashboard setup checklist", () => {
  it("renders the card right before the source status strip", () => {
    const cardIndex = page.indexOf("<AppProjectSetupChecklist");
    const stripIndex = page.indexOf("<AppSourceStatusStrip");

    expect(cardIndex).toBeGreaterThan(-1);
    expect(stripIndex).toBeGreaterThan(cardIndex);
    // Only the card's own tag sits between the two.
    expect(page.slice(cardIndex, stripIndex).match(/<[A-Za-z]/g)).toHaveLength(
      1,
    );
  });

  it("passes the project id and opens the chart's annotation dialog", () => {
    expect(page).toMatch(
      /<AppProjectSetupChecklist[^>]*:project-id="projectId"/s,
    );
    expect(page).toMatch(
      /@add-annotation="performanceChartRef\?\.openAnnotationDialog\(\)"/,
    );
  });

  it("refreshes the card when the chart saved an annotation", () => {
    expect(page).toMatch(/@annotation-created="[^"]*refresh\(\)"/);
    expect(chart).toMatch(/"annotation-created": \[\]/);
  });

  it("emits annotation-created only after the annotation was stored", () => {
    const emitIndex = chart.indexOf('emit("annotation-created")');
    const postIndex = chart.indexOf('method: "POST"');

    expect(chart.match(/emit\("annotation-created"\)/g)).toHaveLength(1);
    // After the POST succeeded, not on the local-only branch before it.
    expect(emitIndex).toBeGreaterThan(postIndex);
    expect(chart.slice(postIndex, emitIndex)).not.toContain("catch (error)");
  });
});

describe("ProjectSetupChecklist", () => {
  it("uses the prototype data and no request in visual prototype mode", () => {
    expect(card).toContain("isVisualPrototypeMode(route.query)");
    expect(card).toMatch(
      /if \(prototype\) return prototypeSetupProgress;\s+try {/,
    );
    expect(card).toContain("setup-progress");
  });

  it("never links to the annotations page, which cannot create one", () => {
    expect(card).not.toContain("/annotations");
    expect(card).toContain("add-annotation");
  });

  it("builds its links from the project id, never as absolute app paths", () => {
    expect(card).toContain("setupStepPath(projectId, step.key)");
    expect(card).not.toMatch(/to="\//);
    expect(card).not.toContain('"/settings');
  });

  it("mounts the live component only while an automatic step is open", () => {
    expect(card).toMatch(/<AppProjectSetupChecklistLive\s+v-if="liveEnabled"/);
    expect(card).toContain('stepState("gscConnected") === "done"');
    expect(card).toContain("!prototype");
  });

  it("hides on dismiss immediately and ignores a failed save", () => {
    expect(card).toContain("dismissedLocally.value = true;");
    expect(card).toMatch(/catch {\s*\/\/ Hidden for this page view/);
  });

  it("opens the project event stream nowhere but in the live component", () => {
    expect(live).toContain("useProjectEvents(");
    expect(card).not.toContain("useProjectEvents");
    expect(page).not.toContain("useProjectEvents");
  });
});

describe("ProjectSetupChecklistLive", () => {
  it("reacts to the import and discovery events and to errors", () => {
    for (const type of [
      "gsc-backfill-complete",
      "gsc-incremental-complete",
      "page-discovery",
      '"error"',
    ]) {
      expect(live).toContain(type);
    }
  });

  it("debounces by one second and clears the timer on unmount", () => {
    expect(live).toMatch(/setTimeout\(\(\) => emit\("refresh"\), 1000\)/);
    expect(live).toContain("onBeforeUnmount");
    expect(live).toContain("clearTimeout");
  });

  it("reloads after every reconnect of the stream, not the first connect", () => {
    expect(live).toContain("watch(isConnected");
    expect(live).toContain("connectedBefore");
  });
});
