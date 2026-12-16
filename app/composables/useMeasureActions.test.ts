import { effectScope, onScopeDispose } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMeasureActions } from "./useMeasureActions";

type Toast = { action: { onClick: () => Promise<void> } };

function setup() {
  const toasts: Toast[] = [];
  const refreshed: unknown[] = [];
  vi.stubGlobal("useI18n", () => ({ t: (key: string) => key }));
  vi.stubGlobal("useNuxtApp", () => ({
    $toast: {
      error: vi.fn(),
      success: (_text: string, options: Toast) => toasts.push(options),
    },
  }));
  vi.stubGlobal("onScopeDispose", onScopeDispose);
  vi.stubGlobal("refreshNuxtData", async (keys: unknown) => {
    refreshed.push(keys);
  });
  vi.stubGlobal("$fetch", async () => ({
    measure: { id: "m1", status: "planned" },
  }));
  return { toasts, refreshed };
}

afterEach(() => vi.unstubAllGlobals());

describe("useMeasureActions undo", () => {
  const measure = { id: "m1", title: "T", status: "planned" as const };

  it("loads the visible lists again when the page that offered it is gone", async () => {
    const { toasts, refreshed } = setup();
    const scope = effectScope();
    const actions = scope.run(() => useMeasureActions("p1"))!;
    await actions.complete(measure, () => {});
    scope.stop();
    refreshed.length = 0;

    await toasts[0]!.action.onClick();
    expect(refreshed).toContainEqual(["measures:p1", "keyword-measures:p1"]);
  });

  it("only reports the change while the page is still there", async () => {
    const { toasts, refreshed } = setup();
    const scope = effectScope();
    const actions = scope.run(() => useMeasureActions("p1"))!;
    const changes: unknown[] = [];
    await actions.complete(measure, (next) => changes.push(next));
    refreshed.length = 0;
    await toasts[0]!.action.onClick();
    expect(changes).toHaveLength(2);
    expect(refreshed).not.toContainEqual([
      "measures:p1",
      "keyword-measures:p1",
    ]);
    scope.stop();
  });
});
