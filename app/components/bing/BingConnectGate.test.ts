/* The gate of a Bing page: loading, failed, not connected, expired, ready. */
import { beforeAll, describe, expect, it } from "vitest";

import type { BingStatus } from "../../composables/useBingStatus";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

type Answer = {
  data: BingStatus | null;
  status: "idle" | "pending" | "success" | "error";
  error?: Error;
};

const status = (patch: Partial<BingStatus> = {}): BingStatus => ({
  configured: true,
  connected: true,
  site: { url: "https://www.beispiel-studio.de/", canSubmit: true },
  connection: { id: 1, accountEmail: "inhaber@beispiel-studio.de" },
  gate: "ok",
  reauthRequiredAt: null,
  lastSyncAt: null,
  lastSyncStatus: "ok",
  datasets: [],
  dataThrough: {
    traffic: null,
    queries: null,
    pages: null,
    crawl: null,
    links: null,
  },
  ...patch,
});

let Gate: unknown;
let answer: Answer;

beforeAll(async () => {
  Gate = await loadSfc("app/components/bing/BingConnectGate.vue", {
    render: true,
    globals: {
      computed: vue.computed,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useLocalePath: () => (path: string) => path,
    },
    modules: {
      "~/composables/useBingStatus": {
        useBingStatus: () => ({
          data: vue.ref(answer.data),
          status: vue.ref(answer.status),
          error: vue.ref(answer.error ?? null),
        }),
      },
      "~~/shared/utils/locale-tag": await import("~~/shared/utils/locale-tag"),
      "~~/shared/utils/oauth-locale":
        await import("~~/shared/utils/oauth-locale"),
    },
  });
}, 30_000);

const render = (next: Answer) => {
  answer = next;
  return mount(
    Gate,
    () => ({ projectId: "p1" }),
    (app) => {
      uiKit(app);
    },
  );
};
const withContent = (next: Answer) => {
  answer = next;
  return mount(
    vue.defineComponent({
      render: () =>
        vue.h(Gate as never, { projectId: "p1" }, () => vue.h("p", "Inhalt")),
    }),
    () => ({}),
    (app) => {
      uiKit(app);
    },
  );
};

describe("BingConnectGate", () => {
  it("shows loading until the status arrives", () => {
    const text = textOf(render({ data: null, status: "pending" }));

    expect(text).toContain("Lädt");
    expect(text).not.toContain("nicht verbunden");
  });

  it("shows a failure, not 'not connected', when the request failed", () => {
    const text = textOf(
      render({ data: null, status: "error", error: new Error("x") }),
    );

    expect(text).toContain("Konnte nicht geladen werden.");
    expect(text).not.toContain("Bing nicht verbunden");
  });

  it("links to the settings when no Bing site is connected", () => {
    const root = render({
      data: status({ connected: false, gate: "missing", site: null }),
      status: "success",
    });

    expect(textOf(root)).toContain("Bing nicht verbunden");
    expect(
      findAll(
        root,
        (node) => node.props.to === "/project/p1/settings/search-console",
      ),
    ).toHaveLength(1);
  });

  it("renders the page when connected", () => {
    const text = textOf(withContent({ data: status(), status: "success" }));

    expect(text).toContain("Inhalt");
    expect(text).not.toContain("abgelaufen");
  });

  it("puts the reconnect banner above the page when access expired", () => {
    const text = textOf(
      withContent({
        data: status({
          gate: "reauth",
          reauthRequiredAt: "2026-12-14T03:56:00.000Z",
        }),
        status: "success",
      }),
    );

    expect(text).toContain("seit 14.12.2026 abgelaufen");
    expect(text).toContain("Neu verbinden");
    expect(text).toContain("Inhalt");
  });
});
