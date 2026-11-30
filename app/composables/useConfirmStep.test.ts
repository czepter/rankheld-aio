/* Where the keyboard goes when a confirm step opens, closes or fails. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { useConfirmStep } from "./useConfirmStep";

beforeEach(() => {
  vi.stubGlobal("ref", vue.ref);
  vi.stubGlobal("nextTick", vue.nextTick);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function open() {
  const focused: string[] = [];
  let busy = false;
  const step = useConfirmStep(() => busy);
  /* The buttons exist only while their side of the swap is rendered, and only
     from the tick after the swap. One is a component, one a plain element. */
  vue.watch(
    step.confirming,
    (confirming) => {
      step.trigger.value = confirming
        ? null
        : { focus: () => focused.push("trigger") };
      step.cancelButton.value = confirming
        ? { $el: { focus: () => focused.push("cancel") } }
        : null;
    },
    { flush: "post" },
  );
  return {
    step,
    focused,
    setBusy: (value: boolean) => {
      busy = value;
    },
  };
}

describe("useConfirmStep", () => {
  it("focuses Cancel when it opens and the new trigger when it closes", async () => {
    const { step, focused } = open();

    await step.ask();
    expect(step.confirming.value).toBe(true);
    expect(await step.cancel()).toBe(true);

    expect(step.confirming.value).toBe(false);
    expect(focused).toEqual(["cancel", "trigger"]);
  });

  it("stays open while the action runs", async () => {
    const { step, focused, setBusy } = open();
    await step.ask();
    setBusy(true);

    expect(await step.cancel()).toBe(false);

    expect(step.confirming.value).toBe(true);
    expect(focused).toEqual(["cancel"]);
  });

  it("puts the focus back inside after a failure", async () => {
    const { step, focused } = open();
    await step.ask();

    await step.keepFocus();

    expect(focused).toEqual(["cancel", "cancel"]);
  });
});

describe.each([
  ["app/components/app/DetailDeleteGroup.vue", "dismiss", "deleting"],
  [
    "app/pages/project/[project]/serp-tracking/competitors/[competitor].vue",
    "dismissUntrack",
    "untracking",
  ],
])("%s", (path, dismiss, busy) => {
  const source = readFileSync(path, "utf8");

  it("closes on Escape, holds while busy and keeps focus on failure", () => {
    expect(source).toContain(`@keydown.esc.stop.prevent="${dismiss}"`);
    expect(source).toContain(`@click="${dismiss}"`);
    expect(source).toContain(`useConfirmStep(() => ${busy}.value)`);
    expect(source).toMatch(
      new RegExp(
        `${busy}\\.value = false;[\\s\\S]{0,80}await keepFocus\\(\\);`,
      ),
    );
  });
});
