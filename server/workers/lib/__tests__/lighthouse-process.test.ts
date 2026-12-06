import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { BUILT_CHILD, runInLighthouseProcess } from "../lighthouse-process";

const job = { endpoint: "ws://b/", headers: {}, url: "https://a/", config: {} };

function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    kill: vi.fn(),
  });
  return { child, start: () => child as unknown as ChildProcess };
}

describe("runInLighthouseProcess", () => {
  it("hands the child its job and returns what it replies", async () => {
    const { child, start } = fakeChild();
    const run = runInLighthouseProcess(
      job,
      new AbortController().signal,
      start,
    );

    expect(child.send).toHaveBeenCalledWith(
      { type: "run", job },
      expect.any(Function),
    );
    child.emit("message", { lhr: { audits: {} } });
    child.emit("exit", 0, null);
    await expect(run).resolves.toEqual({ audits: {} });
  });

  it.each([
    [{ error: "NO_FCP" }, "NO_FCP"],
    [undefined, "Lighthouse process ended (SIGSEGV)"],
  ])("rejects for the reply %o", async (reply, message) => {
    const { child, start } = fakeChild();
    const run = runInLighthouseProcess(
      job,
      new AbortController().signal,
      start,
    );

    if (reply) child.emit("message", reply);
    child.emit("exit", null, "SIGSEGV");
    await expect(run).rejects.toThrow(message);
  });

  it("keeps a result that arrived before the deadline passed", async () => {
    const { child, start } = fakeChild();
    const abort = new AbortController();
    const run = runInLighthouseProcess(job, abort.signal, start);

    child.emit("message", { lhr: "done" });
    abort.abort(new Error("out of time"));
    child.emit("exit", 0, null);
    await expect(run).resolves.toBe("done");
  });

  it("asks the child to stop, and kills one that does not", async () => {
    vi.useFakeTimers();
    try {
      const { child, start } = fakeChild();
      const abort = new AbortController();
      const run = runInLighthouseProcess(job, abort.signal, start);
      const outcome = expect(run).rejects.toThrow("out of time");

      abort.abort(new Error("out of time"));
      expect(child.send).toHaveBeenLastCalledWith(
        { type: "abort" },
        expect.any(Function),
      );
      expect(child.kill).not.toHaveBeenCalled();
      vi.advanceTimersByTime(10_000);
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");

      child.emit("exit", null, "SIGKILL");
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });
});

it("looks for the child where the build puts it", () => {
  const worker = "file:///app/.output/server/workers/index.mjs";
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

  expect(new URL(BUILT_CHILD, worker).pathname).toBe(
    "/app/.output/lighthouse/child.mjs",
  );
  expect(scripts["build:worker"]).toContain(
    "--outfile=.output/lighthouse/child.mjs",
  );
});
