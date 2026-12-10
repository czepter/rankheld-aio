import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import type { UserNotification } from "../../shared/types/user-notifications";
import { inboxPath, inboxTimeKey } from "./inbox";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, path), "utf8");

const item = (
  kind: UserNotification["kind"],
  count: number | null,
): UserNotification => ({
  kind,
  project: { id: "abc", name: "Shop" },
  at: "2026-11-28T18:12:00.000Z",
  count,
});

describe("notification entries", () => {
  it("links each kind to the page that shows it", () => {
    expect(inboxPath(item("reauth", null))).toBe(
      "/project/abc/settings/search-console",
    );
    expect(inboxPath(item("sync-error", 2))).toBe(
      "/project/abc/settings/search-console",
    );
    expect(inboxPath(item("serp-failed", 2))).toBe(
      "/project/abc/serp-tracking/keywords",
    );
  });

  it("says since when, or when the last one was", () => {
    expect(inboxTimeKey(item("reauth", null))).toBe("inbox.since");
    expect(inboxTimeKey(item("sync-error", 1))).toBe("inbox.lastOne");
    expect(inboxTimeKey(item("serp-failed", 3))).toBe("inbox.lastMany");
  });

  it("is named in both languages", () => {
    for (const locale of ["de", "en"]) {
      const messages = read(`../../i18n/locales/${locale}.ts`);
      for (const key of [
        "title",
        "loading",
        "failed",
        "empty",
        "more",
        "since",
        "lastOne",
        "lastMany",
        '"sync-error"',
        '"serp-failed"',
        "reauth",
      ]) {
        expect(messages).toMatch(new RegExp(`inbox: \\{[\\s\\S]*?${key}:`));
      }
    }
  });
});

describe("the notification panel", () => {
  const component = read("../components/app/AppNotifications.vue");

  it("loads on every open and never reads a failure as empty", () => {
    expect(component).toContain("if (isOpen) void load();");
    expect(component).toContain("sectionState(status.value, data.value)");
    expect(component).toContain(`v-if="state !== 'ready'"`);
    expect(component).toContain('v-else-if="data!.items.length === 0"');
  });

  it("is a labelled popover and has no badge", () => {
    expect(component).toContain("<PopoverTrigger as-child>");
    expect(component).toContain(`:aria-label="$t('inbox.title')"`);
    expect(component).not.toMatch(/rounded-full|unread/i);
  });
});
