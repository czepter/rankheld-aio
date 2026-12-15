import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import type { AuditOptions, AuditRunDto } from "../../shared/types/audit";
import {
  addPattern,
  durationText,
  formFrom,
  isValidMaxPages,
  drawerLighthouse,
  lighthouseFrom,
  lighthouseOption,
  requestBody,
  requestError,
  runChip,
  runNotice,
  skipReasonKey,
  statusTone,
} from "./audit-model";

const run = (values: Partial<AuditRunDto> = {}): AuditRunDto => ({
  cuid: "r1",
  status: "completed",
  stopReason: "finished",
  trigger: "manual",
  options: {
    startUrl: "https://example.com/",
    maxPages: 50,
    lighthouse: "off",
    renderJavascript: false,
    excludePaths: [],
  },
  startUrl: "https://example.com/",
  createdAt: "2026-12-04T13:02:00.000Z",
  startedAt: "2026-12-04T13:02:00.000Z",
  finishedAt: "2026-12-04T13:10:00.000Z",
  cancelRequestedAt: null,
  pagesCrawled: 50,
  pagesFailed: 0,
  urlsSkippedRobots: 0,
  urlsSkippedExcluded: 0,
  urlsDropped: 0,
  frontierRemaining: 0,
  renderedPages: 0,
  isComplete: true,
  blockReason: null,
  errorMessage: null,
  summary: null,
  prunedAt: null,
  ...values,
});

const lookup = (dictionary: unknown, key: string) =>
  key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      dictionary,
    );

const expectWorded = (key: string) => {
  expect(lookup(de, key), `de ${key}`).toBeTypeOf("string");
  expect(lookup(en, key), `en ${key}`).toBeTypeOf("string");
};

/** Every way a run can stand. */
const variants: AuditRunDto[] = [
  run(),
  run({ isComplete: false }),
  run({ isComplete: false, urlsDropped: 3 }),
  ...(
    ["page_limit", "time_limit", "rate_limited", "render_limit"] as const
  ).map((stopReason) => run({ stopReason, isComplete: false })),
  run({ status: "queued", stopReason: null }),
  run({ status: "running", stopReason: null }),
  run({ status: "cancelled", stopReason: "cancelled" }),
  ...(
    [
      "forbidden",
      "challenge",
      "robots_disallowed",
      "robots_unreachable",
    ] as const
  ).map((blockReason) => run({ status: "blocked", blockReason })),
  ...(["no_property", "host_not_covered"] as const).map((blockReason) =>
    run({ status: "failed", stopReason: "error", blockReason }),
  ),
  run({ status: "failed", stopReason: "worker_restart" }),
  ...[
    "SEARCH_CONSOLE_UNAVAILABLE",
    "QUEUE_UNAVAILABLE",
    "START_URL_EXCLUDED",
    "TOO_MANY_REDIRECTS",
    "INVALID_REDIRECT",
    "INTERNAL_ERROR",
    "ENOTFOUND",
    null,
  ].map((errorMessage) =>
    run({ status: "failed", stopReason: "error", errorMessage }),
  ),
  run({ prunedAt: "2026-12-04T13:10:00.000Z" }),
];

describe("audit run wording", () => {
  it("has both languages for every chip and notice", () => {
    for (const variant of variants) {
      expectWorded(runChip(variant).key);
      const notice = runNotice(variant);
      if (!notice) continue;
      expectWorded(notice.titleKey);
      expectWorded(notice.textKey);
    }
  });

  it("says nothing about a run that shows everything", () => {
    expect(runNotice(run())).toBeNull();
    expect(runNotice(run({ status: "running" }))).toBeNull();
  });

  it("counts what a page limit left unchecked", () => {
    const notice = runNotice(
      run({
        stopReason: "page_limit",
        frontierRemaining: 200,
        urlsDropped: 31,
      }),
    );
    expect(notice?.params).toMatchObject({ pages: 50, remaining: 231 });
  });

  it("points a missing property at Search Console", () => {
    const notice = runNotice(
      run({ status: "failed", blockReason: "no_property" }),
    );
    expect(notice?.gscLink).toBe(true);
  });
});

describe("audit request errors", () => {
  const refused = (statusMessage: string, data?: object) => ({
    statusCode: 422,
    data: { statusMessage, data },
  });

  it("names the host and the property that does not cover it", () => {
    expect(
      requestError(
        refused("AUDIT_HOST_NOT_ALLOWED", {
          reason: "host_not_covered",
          host: "shop.example.com",
          propertyUrl: "https://example.com/",
        }),
      ),
    ).toMatchObject({
      key: "audit.errors.hostNotCovered",
      params: {
        host: "shop.example.com",
        property: "https://example.com/",
      },
      gscLink: true,
    });
  });

  it("has both languages for every refusal", () => {
    const errors = [
      refused("AUDIT_HOST_NOT_ALLOWED", { reason: "no_property" }),
      refused("AUDIT_HOST_NOT_ALLOWED", { reason: "host_not_covered" }),
      ...[
        "AUDIT_INVALID_OPTIONS",
        "AUDIT_INVALID_START_URL",
        "AUDIT_START_URL_EXCLUDED",
        "AUDIT_RENDER_UNAVAILABLE",
        "AUDIT_RUN_ACTIVE",
        "AUDIT_RUN_NOT_ACTIVE",
      ].map((code) => refused(code)),
      { statusCode: 503 },
      new Error("offline"),
    ];
    for (const error of errors) expectWorded(requestError(error).key);
    expect(requestError({ statusCode: 503 }).key).toBe(
      "audit.errors.unavailable",
    );
    expect(requestError(refused("AUDIT_RUN_ACTIVE")).runActive).toBe(true);
  });

  it("words every reason a schedule skips for", () => {
    for (const reason of [
      "no_property",
      "host_not_covered",
      "AUDIT_RUN_ACTIVE",
      "error",
    ]) {
      expectWorded(skipReasonKey(reason));
    }
  });
});

describe("audit start form", () => {
  it("starts from the defaults and drops what the server cannot do", () => {
    expect(formFrom(null, true)).toEqual({
      startUrl: "",
      maxPages: "50",
      renderJavascript: false,
      excludePaths: [],
    });
    const options = { ...run().options, renderJavascript: true };
    expect(formFrom(options, false).renderJavascript).toBe(false);
    expect(formFrom(options, true).renderJavascript).toBe(true);
  });

  it("accepts only the pages the server accepts", () => {
    expect(["10", "10000", 50].map(isValidMaxPages)).toEqual([
      true,
      true,
      true,
    ]);
    expect(["9", "10001", "12.5", ""].map(isValidMaxPages)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("adds an exclude pattern once and at most twenty", () => {
    expect(addPattern([], " /tag/* ")).toEqual(["/tag/*"]);
    expect(addPattern(["/tag/*"], "/tag/*")).toEqual(["/tag/*"]);
    expect(addPattern([], "x".repeat(201))).toEqual([]);
    const full = Array.from({ length: 20 }, (_, i) => `/p${i}`);
    expect(addPattern(full, "/more")).toBe(full);
  });

  it("leaves an empty start URL to the server", () => {
    expect(requestBody(formFrom(null, false))).toEqual({
      maxPages: 50,
      renderJavascript: false,
      excludePaths: [],
    });
    expect(
      requestBody({ ...formFrom(null, false), startUrl: " a.test " }).startUrl,
    ).toBe("a.test");
  });

  it("sends the Lighthouse choice only when it is made", () => {
    const form = formFrom(null, false);
    expect(requestBody(form)).not.toHaveProperty("lighthouse");
    expect(requestBody(form, "off").lighthouse).toBe("off");
    expect(requestBody(form, "auto").lighthouse).toBe("auto");
  });
});

describe("lighthouse switch of the start drawer", () => {
  const saved = (lighthouse: AuditOptions["lighthouse"]): AuditOptions => ({
    startUrl: "https://beispiel-studio.de/",
    maxPages: 100,
    lighthouse,
    renderJavascript: false,
    excludePaths: [],
  });

  it("is on by default when rendering is available", () => {
    expect(lighthouseFrom(null, true)).toBe(true);
    expect(lighthouseFrom(saved("auto"), true)).toBe(true);
  });

  it("follows the saved options", () => {
    expect(lighthouseFrom(saved("off"), true)).toBe(false);
  });

  it("starts on in the drawer without a schedule, whatever the last run holds", () => {
    // Runs from before the switch carry "off" that nobody chose.
    expect(drawerLighthouse(null, true)).toBe(true);
  });

  it("starts from the schedule's own choice in the drawer", () => {
    expect(drawerLighthouse({ options: saved("off") }, true)).toBe(false);
    expect(drawerLighthouse({ options: saved("auto") }, true)).toBe(true);
    expect(drawerLighthouse({ options: saved("auto") }, false)).toBe(false);
  });

  it("is off without rendering, whatever was saved", () => {
    expect(lighthouseFrom(null, false)).toBe(false);
    expect(lighthouseFrom(saved("auto"), false)).toBe(false);
  });

  it("sends auto or off with the run and the schedule", () => {
    const form = formFrom(null, true);
    expect(requestBody(form, lighthouseOption(true, true)).lighthouse).toBe(
      "auto",
    );
    expect(requestBody(form, lighthouseOption(false, true)).lighthouse).toBe(
      "off",
    );
    expect(requestBody(form, lighthouseOption(true, false)).lighthouse).toBe(
      "off",
    );
  });
});

describe("audit formatting", () => {
  const t = (key: string, params: Record<string, string | number>) =>
    `${key.split(".").at(-1)} ${Object.values(params).join(" ")}`;

  it("shows the two largest units of a duration", () => {
    expect(durationText(t, 41_000)).toBe("seconds 41");
    expect(durationText(t, 461_000)).toBe("minutes 7 41");
    expect(durationText(t, 3_900_000)).toBe("hours 1 5");
  });

  it("tones a status by its class", () => {
    expect([200, 301, 404, 500, null].map(statusTone)).toEqual([
      "ok",
      "neutral",
      "warn",
      "bad",
      "neutral",
    ]);
  });
});

describe("a note from a finding", () => {
  it("is dated to the run, not to today", () => {
    const source = readFileSync(
      fileURLToPath(
        new URL("../components/app/AuditCheckDetail.vue", import.meta.url),
      ),
      "utf8",
    );

    expect(source).toContain(':default-date="timestampIsoDay(run.createdAt)"');
  });
});

describe("audit locale", () => {
  const flatten = (value: unknown, prefix = ""): string[] =>
    value === null || typeof value !== "object"
      ? [prefix]
      : Object.entries(value as Record<string, unknown>).flatMap(
          ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
        );

  it("keeps de and en in step", () => {
    expect(flatten(de.audit).sort()).toEqual(flatten(en.audit).sort());
  });

  it("words every key the audit pages name", () => {
    const sources = [
      "../components/app/AuditCheckDetail.vue",
      "../components/app/AuditFindingValue.vue",
      "../components/app/AuditIssues.vue",
      "../components/app/AuditLiveView.vue",
      "../components/app/AuditPagePanel.vue",
      "../components/app/AuditPageTable.vue",
      "../components/app/AuditPages.vue",
      "../components/app/AuditRequestError.vue",
      "../components/app/AuditRunMenu.vue",
      "../components/app/AuditRunNotice.vue",
      "../components/app/AuditRunOverview.vue",
      "../components/app/AuditStartDrawer.vue",
      "../pages/project/[project]/onpage/audit/index.vue",
      "../pages/project/[project]/onpage/audit/[runCuid].vue",
      "../pages/project/[project]/onpage/index.vue",
      "./audit-results.ts",
    ].map((path) =>
      readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8"),
    );
    const keys = sources.flatMap((source) =>
      [...source.matchAll(/(?<![\w$])\$?t\(\s*["'`](audit\.[\w.]+)["'`]/g)].map(
        (match) => match[1]!,
      ),
    );

    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) expectWorded(key);
  });
});
