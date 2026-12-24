/* The Bing half of the Search Performance settings in each of its states. */
import { beforeAll, describe, expect, it } from "vitest";

import * as bingStatus from "../../composables/useBingStatus";
import type { BingStatus } from "../../composables/useBingStatus";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

const connected: BingStatus = {
  configured: true,
  connected: true,
  site: { url: "https://www.beispiel-studio.de/", canSubmit: true },
  connection: { id: 1, accountEmail: "inhaber@beispiel-studio.de" },
  gate: "ok",
  reauthRequiredAt: null,
  lastSyncAt: "2026-12-19T03:55:00.000Z",
  lastSyncStatus: "ok",
  datasets: [
    {
      dataset: "traffic",
      status: "ok",
      completedAt: "2026-12-19T03:55:00.000Z",
      rowsWritten: 48210,
      errorCode: null,
    },
  ],
  dataThrough: {
    traffic: "2026-12-17",
    queries: null,
    pages: null,
    crawl: null,
    links: null,
  },
};
const none: BingStatus = {
  ...connected,
  connected: false,
  site: null,
  connection: null,
  gate: "missing",
  lastSyncAt: null,
  lastSyncStatus: null,
  datasets: [],
};

let Card: unknown;

beforeAll(async () => {
  Card = await loadSfc("app/components/bing/BingConnectionCard.vue", {
    render: true,
    globals: {
      computed: vue.computed,
      ref: vue.ref,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useAsyncData: () => ({
        data: vue.ref({ remaining: 9870, limit: 10000 }),
      }),
    },
    modules: {
      "~/composables/useBingStatus": bingStatus,
      "~~/shared/utils/locale-tag": await import("~~/shared/utils/locale-tag"),
      "~~/shared/utils/oauth-locale":
        await import("~~/shared/utils/oauth-locale"),
      "~/utils/prototype-format": await import("../../utils/prototype-format"),
      "~/utils/project-syncs-state":
        await import("../../utils/project-syncs-state"),
    },
  });
}, 30_000);

const render = (
  props: Partial<{
    status: BingStatus | null;
    pending: boolean;
    failed: boolean;
    problem: string | null;
  }>,
) =>
  mount(
    Card,
    () => ({
      projectId: "p1",
      status: connected,
      pending: false,
      failed: false,
      ...props,
    }),
    (app) => {
      uiKit(app);
      app.component("Button", box("button"));
      app.component("RhChip", box("span"));
      for (const name of [
        "DropdownMenu",
        "DropdownMenuTrigger",
        "DropdownMenuContent",
        "DropdownMenuItem",
        "Dialog",
        "DialogContent",
        "DialogHeader",
        "DialogTitle",
        "DialogDescription",
        "DialogFooter",
      ]) {
        app.component(name, box("div"));
      }
      app.component(
        "AppPrototypeDataTable",
        vue.defineComponent({
          props: { rows: { type: Array, required: true } },
          setup: (props) => () =>
            vue.h(
              "div",
              (props.rows as Array<Record<string, unknown>>).map((row) =>
                vue.h("p", `${row.label} ${row.rows} ${row.last}`),
              ),
            ),
        }),
      );
    },
  );

describe("BingConnectionCard", () => {
  it("offers to connect when no Bing site is bound", () => {
    const text = textOf(render({ status: none }));

    expect(text).toContain("Bing nicht verbunden");
    expect(text).toContain("Mit Bing verbinden");
    expect(text).not.toContain("Jetzt synchronisieren");
  });

  it("links the connect button to the OAuth start for this project", () => {
    const anchors = findAll(
      render({ status: none }),
      (node) => node.tag === "a" && String(node.props.href).includes("oauth"),
    );

    expect(anchors.map((node) => node.props.href)).toEqual([
      "/api/bing/oauth-start?projectCuid=p1&returnTo=settings-bing&locale=de",
    ]);
  });

  it("says Bing is not set up on the server, without a connect button", () => {
    const text = textOf(render({ status: { ...none, configured: false } }));

    expect(text).toContain("Bing ist auf diesem Server nicht eingerichtet");
    expect(text).not.toContain("Mit Bing verbinden");
  });

  it("shows the site, the account, the scope and the sync state when connected", () => {
    const text = textOf(render({}));

    expect(text).toContain("https://www.beispiel-studio.de/");
    expect(text).toContain("Konto: inhaber@beispiel-studio.de");
    expect(text).toContain("Lesen und Einreichen");
    expect(text).toContain("Aktuell");
    expect(text).toContain("Jetzt synchronisieren");
    expect(text).toContain("bis 17.12.2026");
    expect(text).toContain("9.870 frei");
    expect(text).toContain("von 10.000 heute");
    expect(text).toContain("Suchverkehr, täglich 48.210");
  });

  it("shows the expired banner with a reconnect link and no sync button", () => {
    const text = textOf(
      render({
        status: {
          ...connected,
          gate: "reauth",
          reauthRequiredAt: "2026-12-14T03:56:00.000Z",
          lastSyncStatus: "auth_expired",
        },
      }),
    );

    expect(text).toContain(
      "Der Zugriff auf Bing ist seit 14.12.2026 abgelaufen",
    );
    expect(text).toContain("Zugriff abgelaufen");
    expect(text).toContain("Neu verbinden");
    expect(text).not.toContain("Jetzt synchronisieren");
  });

  it("names a missing refresh token from the OAuth return", () => {
    const text = textOf(
      render({ status: none, problem: "missing-refresh-token" }),
    );

    expect(text).toContain("keinen dauerhaften Zugriff");
  });

  it("does not claim 'not connected' while loading or after a failed request", () => {
    const loading = textOf(render({ status: null, pending: true }));
    const failed = textOf(render({ status: null, failed: true }));

    expect(loading).toContain("Lädt");
    expect(loading).not.toContain("Bing nicht verbunden");
    expect(failed).toContain("Der Bing-Status konnte nicht geladen werden.");
    expect(failed).not.toContain("Bing nicht verbunden");
  });
});
