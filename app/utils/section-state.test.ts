import { describe, expect, it } from "vitest";

import { englishT, germanT } from "../test/locale-t";
import {
  blankKpi,
  combineStates,
  SECTION_FAILED,
  SECTION_LOADING,
  sectionState,
  stateText,
} from "./section-state";

describe("sectionState", () => {
  it("is loading before an answer, with or without data left over", () => {
    for (const status of ["idle", "pending"] as const) {
      expect(sectionState(status, null)).toBe("loading");
      expect(sectionState(status, { rows: [] })).toBe("loading");
    }
  });

  it("is ready only with an answer", () => {
    expect(sectionState("success", { rows: [] })).toBe("ready");
    expect(sectionState("success", 0)).toBe("ready");
    expect(sectionState("success", null)).toBe("loading");
    expect(sectionState("success", undefined)).toBe("loading");
  });

  it("is failed after an error, even with data", () => {
    expect(sectionState("error", null)).toBe("failed");
    expect(sectionState("error", { rows: [1] })).toBe("failed");
  });
});

describe("combineStates", () => {
  it("fails if one input failed, loads while one is loading", () => {
    expect(combineStates("ready", "ready")).toBe("ready");
    expect(combineStates("ready", "loading")).toBe("loading");
    expect(combineStates("loading", "failed")).toBe("failed");
    expect(combineStates("failed", "ready")).toBe("failed");
  });
});

describe("state texts", () => {
  it("tells loading and failed apart", () => {
    expect(stateText("loading", germanT)).toBe(SECTION_LOADING);
    expect(stateText("failed", germanT)).toBe(SECTION_FAILED);
    expect(stateText("loading", englishT)).toBe("Loading …");
    expect(stateText("failed", englishT)).toBe("Could not be loaded.");
    expect(SECTION_LOADING).toBe("Lädt …");
    expect(SECTION_FAILED).toBe("Konnte nicht geladen werden.");
  });

  it("gives a KPI without a number no unit, change, meter or sparkline", () => {
    expect(blankKpi("clicks", "Klicks", SECTION_FAILED)).toEqual({
      key: "clicks",
      label: "Klicks",
      value: "—",
      change: null,
      tone: "neutral",
      note: SECTION_FAILED,
      info: undefined,
    });
  });
});
