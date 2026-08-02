import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { __resetEnvCacheForTests } from "../env";
import {
  __resetSerpRawStorageForTests,
  getSerpRawStorage,
} from "../serp-raw-storage";

/**
 * The client this covers replaced a Nitro `useStorage` mount that existed only
 * in the server process, so the worker wrote nothing. These tests pin the two
 * properties that failure depended on: the base path is honoured, and a key
 * lands as a real file on disk.
 */

const REQUIRED_ENV = {
  DATABASE_URL: "postgres://app:app@localhost:5432/app",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_URL: "http://localhost:9999",
};

let tempBase: string;
let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  Object.assign(process.env, REQUIRED_ENV);
  tempBase = mkdtempSync(join(tmpdir(), "serp-raw-"));
  __resetEnvCacheForTests();
  __resetSerpRawStorageForTests();
});

afterEach(() => {
  rmSync(tempBase, { recursive: true, force: true });
  process.env = savedEnv;
  __resetEnvCacheForTests();
  __resetSerpRawStorageForTests();
});

describe("getSerpRawStorage", () => {
  it("writes a key to SERP_RAW_BASE as a real file", async () => {
    process.env.SERP_RAW_BASE = tempBase;
    __resetEnvCacheForTests();

    await getSerpRawStorage().setItem("42/2026-08-02/task-1.json", '{"a":1}');

    expect(
      readFileSync(join(tempBase, "42", "2026-08-02", "task-1.json"), "utf8"),
    ).toBe('{"a":1}');
  });

  it("reuses one client across calls", () => {
    process.env.SERP_RAW_BASE = tempBase;
    __resetEnvCacheForTests();

    expect(getSerpRawStorage()).toBe(getSerpRawStorage());
  });

  it("builds a client without SERP_RAW_BASE set", () => {
    delete process.env.SERP_RAW_BASE;
    __resetEnvCacheForTests();

    // The default is relative to cwd, so this asserts construction only —
    // writing here would litter the repo's own .data directory.
    expect(getSerpRawStorage()).toBeDefined();
  });
});
