import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  BROWSER_SLOTS,
  capacityPerDay,
  checkReadOnlyRole,
  parseArgs,
  render,
} from "../../../../scripts/cwv-capacity.mjs";

const SOURCE = readFileSync(
  resolve(__dirname, "../../../../scripts/cwv-capacity.mjs"),
  "utf8",
);

/** What the script keeps to, as the SERP quality report does. */
describe("scripts/cwv-capacity.mjs stays read-only", () => {
  it("reads AGENT_DATABASE_URL only", () => {
    const names = [...SOURCE.matchAll(/\b([A-Z][A-Z_]*DATABASE_URL)\b/g)].map(
      (match) => match[1],
    );
    expect(new Set(names)).toEqual(new Set(["AGENT_DATABASE_URL"]));
  });

  it("imports nothing from the server", () => {
    expect(SOURCE).not.toMatch(/from\s+["'](#server|~~|@\/|\.\.\/server)/);
  });

  it("holds no statement that writes", () => {
    expect(SOURCE).not.toMatch(
      /\b(insert\s+into|update\s+\w+\s+set|delete\s+from|truncate|drop\s+table|alter\s+table)\b/i,
    );
  });

  it("runs in a read-only transaction after checking the role", () => {
    expect(SOURCE).toContain('sql.begin("read only"');
    expect(SOURCE.indexOf("await checkReadOnlyRole(tx)")).toBeLessThan(
      SOURCE.indexOf("const perDevice"),
    );
  });
});

describe("checkReadOnlyRole", () => {
  const tx = (row: unknown) => async () => [row];

  it("accepts the read-only role", async () => {
    await expect(
      checkReadOnlyRole(tx({ role: "rankheld_agent_ro", can_write: false })),
    ).resolves.toBeUndefined();
  });

  it("refuses another role", async () => {
    await expect(
      checkReadOnlyRole(tx({ role: "app", can_write: false })),
    ).rejects.toThrow(/Abbruch vor der ersten Datenabfrage/);
  });

  it("refuses a role that can write", async () => {
    await expect(
      checkReadOnlyRole(tx({ role: "rankheld_agent_ro", can_write: true })),
    ).rejects.toThrow(/Schreibrechte/);
  });
});

describe("capacity", () => {
  it("defaults to the worker's one browser slot", () => {
    expect(BROWSER_SLOTS).toBe(1);
    expect(parseArgs([])).toEqual({ days: 30, concurrent: BROWSER_SLOTS });
  });

  it("parses its arguments and refuses others", () => {
    expect(parseArgs(["--days=7", "--concurrent=2"])).toEqual({
      days: 7,
      concurrent: 2,
    });
    expect(() => parseArgs(["--days=0"])).toThrow();
    expect(() => parseArgs(["--x=1"])).toThrow();
  });

  it("is slots x a day's seconds over the mean duration", () => {
    expect(capacityPerDay(20_000, 1)).toBe(4320);
    expect(capacityPerDay(20_000, 3)).toBe(12_960);
    expect(capacityPerDay(null, 1)).toBeNull();
  });

  it("renders without a measured duration", () => {
    const text = render({
      days: 30,
      concurrent: 1,
      runs: 0,
      runsPerDay: 0,
      busiestDay: null,
      pages: 0,
      meanMs: null,
      capacityPerDay: null,
      perDevice: [],
    });
    expect(text).toContain("nicht berechenbar");
  });
});
