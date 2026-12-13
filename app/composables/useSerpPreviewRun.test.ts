/* Polling a pending preview: it ends with the component and after repeated
   failures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { mount } from "../test/mount";
import {
  PREVIEW_POLL_FAILURES,
  PREVIEW_POLL_MS,
  useSerpPreviewRun,
} from "./useSerpPreviewRun";

const PENDING = { cuid: "v1", state: "pending", rows: [] };

function run(answer: () => Promise<unknown>) {
  const $fetch = vi.fn((url: string) =>
    url.endsWith("/spend") ? Promise.resolve(null) : answer(),
  );
  vi.stubGlobal("$fetch", $fetch);
  vi.stubGlobal("useI18n", () => ({ t: (key: string) => key }));
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));

  let composable!: ReturnType<typeof useSerpPreviewRun>;
  let app!: { unmount: () => void };
  mount(
    vue.defineComponent({
      setup() {
        composable = useSerpPreviewRun("p", () => ({
          keyword: "a",
          locationCode: 9,
          languageCode: "de",
          device: "desktop",
          depth: 10,
        }));
        return () => null;
      },
    }),
    () => ({}),
    (instance) => {
      app = instance;
    },
  );
  const polls = () =>
    $fetch.mock.calls.filter(([url]) => url.endsWith("/serp-previews/v1"))
      .length;
  return { composable, polls, unmount: () => app.unmount() };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SERP preview polling", () => {
  it("stays stopped when a request answers after unmount", async () => {
    let release: (value: unknown) => void = () => {};
    const { composable, polls, unmount } = run(
      () => new Promise((resolve) => (release = resolve)),
    );

    void composable.load("v1");
    unmount();
    release(PENDING);
    await vi.advanceTimersByTimeAsync(PREVIEW_POLL_MS * 5);

    expect(polls()).toBe(1);
  });

  it("stops after several failures in a row and can be resumed", async () => {
    let down = false;
    const { composable, polls } = run(async () => {
      if (down) throw new Error("404");
      return PENDING;
    });

    await composable.load("v1");
    down = true;
    await vi.advanceTimersByTimeAsync(
      PREVIEW_POLL_MS * (PREVIEW_POLL_FAILURES + 3),
    );

    expect(polls()).toBe(1 + PREVIEW_POLL_FAILURES);
    expect(composable.pollFailed.value).toBe(true);

    down = false;
    composable.resumePolling();
    await vi.advanceTimersByTimeAsync(PREVIEW_POLL_MS);

    expect(composable.pollFailed.value).toBe(false);
    expect(polls()).toBe(2 + PREVIEW_POLL_FAILURES);
  });
});
