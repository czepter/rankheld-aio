import mjml2html from "mjml";
import { Cron } from "croner";
import { describe, expect, it } from "vitest";

import {
  serpCatchUp,
  serpCatchUpSubject,
  type SerpCatchUpProps,
} from "#server/emails/templates/serpCatchUp";
import { workerTaskScheduleDefinitions } from "#server/services/scheduling/worker-task-schedules";

import {
  SERP_CATCH_UP_CRON,
  isLastCatchUpAttempt,
  operatorErrorText,
} from "../catch-up";

const runsOn = (from: string, until: string) => {
  const cron = new Cron(SERP_CATCH_UP_CRON, { paused: true, timezone: "UTC" });
  const runs: string[] = [];
  let next = cron.nextRun(new Date(from));
  while (next && next < new Date(until)) {
    runs.push(next.toISOString().slice(11, 16));
    next = cron.nextRun(next);
  }
  return runs;
};

describe("SERP catch-up window", () => {
  it("tries hourly from 05:30 to 20:30 UTC, sixteen times a day", () => {
    const runs = runsOn("2026-12-25T00:00:00Z", "2026-12-26T00:00:00Z");
    expect(runs).toHaveLength(16);
    expect(runs[0]).toBe("05:30");
    expect(runs.at(-1)).toBe("20:30");
  });

  it("starts after the daily run and its follow-ups", () => {
    // Daily run 04:00, at most three follow-ups ten minutes apart.
    expect(
      runsOn("2026-12-25T00:00:00Z", "2026-12-26T00:00:00Z")[0]! > "04:30",
    ).toBe(true);
  });

  it("is listed in the admin schedules with the same expression", () => {
    const schedule = workerTaskScheduleDefinitions.find(
      (entry) => entry.id === "serp-catch-up",
    );
    expect(schedule?.cronExpression).toBe(SERP_CATCH_UP_CRON);
  });

  it("treats only the 20:xx attempt as the last of the day", () => {
    expect(isLastCatchUpAttempt(new Date("2026-12-25T19:30:00Z"))).toBe(false);
    expect(isLastCatchUpAttempt(new Date("2026-12-25T20:30:00Z"))).toBe(true);
  });
});

describe("operatorErrorText", () => {
  it("removes credentials from the error", () => {
    const text = operatorErrorText(
      new Error("connect to https://login:s3cret@api.dataforseo.com failed"),
    );
    expect(text).not.toContain("s3cret");
    expect(text).toContain("api.dataforseo.com");
  });

  it("shortens a long error", () => {
    expect(operatorErrorText("x".repeat(1_000))).toHaveLength(300);
  });
});

describe("SERP catch-up mail", () => {
  const base: SerpCatchUpProps = {
    missing: 8,
    date: "2026-12-25",
    lastAttempt: "20:30",
    lastError:
      "DataForSEO /v3/serp/google/organic/task_post connection failed: fetch failed",
    link: "https://aio.rankheld.de/admin/dataforseo",
  };

  async function html(props: SerpCatchUpProps, locale: "de" | "en") {
    const result = await mjml2html(serpCatchUp({ ...props, locale }), {
      validationLevel: "strict",
    });
    expect(result.errors ?? []).toEqual([]);
    return result.html;
  }

  it("compiles in both languages with the count, the day and the error", async () => {
    for (const locale of ["de", "en"] as const) {
      const out = await html(base, locale);
      expect(out).toContain("2026-12-25");
      expect(out).toContain("fetch failed");
      expect(out).toContain("20:30");
    }
    expect(await html({ ...base, lastError: null }, "de")).toContain(
      "Kein Fehler gespeichert",
    );
  });

  it("uses the singular for one missing measurement", () => {
    expect(serpCatchUpSubject(base, "de")).toBe(
      "Rank-Tracking: 8 Messungen am 2026-12-25 ausgeblieben",
    );
    expect(serpCatchUpSubject({ ...base, missing: 1 }, "en")).toBe(
      "Rank tracking: 1 measurement missing on 2026-12-25",
    );
  });

  it("escapes the error text", async () => {
    const out = await html({ ...base, lastError: "<b>boom</b>" }, "en");
    expect(out).not.toContain("<b>boom</b>");
  });
});
