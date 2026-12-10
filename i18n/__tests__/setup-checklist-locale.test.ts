import { describe, expect, it } from "vitest";

import { SETUP_STEP_KEYS } from "../../shared/utils/project-setup-checklist";
import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe("setupChecklist locale keys", () => {
  it("keeps de and en in step", () => {
    expect(flatten(de.setupChecklist).sort()).toEqual(
      flatten(en.setupChecklist).sort(),
    );
  });

  it("has no empty text in either language", () => {
    for (const block of [de.setupChecklist, en.setupChecklist]) {
      const walk = (value: unknown) => {
        if (typeof value === "string") expect(value.trim()).not.toBe("");
        else if (value && typeof value === "object")
          Object.values(value).forEach(walk);
      };
      walk(block);
    }
  });

  it("covers every step with a title and an action", () => {
    for (const locale of [de, en]) {
      for (const key of SETUP_STEP_KEYS) {
        const step = locale.setupChecklist.steps[key] as Record<string, string>;
        expect(step.title, `${key}.title`).toBeTruthy();
        expect(step.action, `${key}.action`).toBeTruthy();
      }
    }
  });

  it("covers every step state shown in the card", () => {
    for (const locale of [de, en]) {
      expect(Object.keys(locale.setupChecklist.state).sort()).toEqual([
        "attention",
        "done",
        "running",
        "todo",
      ]);
    }
  });

  it("covers the detail hints the component can ask for", () => {
    for (const locale of [de, en]) {
      const steps = locale.setupChecklist.steps;
      expect(steps.gscConnected.hint).toBeTruthy();
      expect(steps.gscFirstData.hint).toBeTruthy();
      expect(steps.pagesDiscovered.hint).toBeTruthy();
      expect(steps.gscConnected.hintReauth).toBeTruthy();
      expect(steps.gscConnected.actionReauth).toBeTruthy();
      expect(steps.gscFirstData.hintRunning).toBeTruthy();
      expect(steps.gscFirstData.hintSyncError).toBeTruthy();
      expect(steps.pagesDiscovered.hintNoSitemap).toBeTruthy();
    }
  });
});
