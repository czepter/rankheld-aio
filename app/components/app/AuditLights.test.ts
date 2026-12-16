import { describe, expect, it } from "vitest";

import { renderPageComponent, textOf } from "../../test/render-page-component";
import { vue } from "../../test/load-sfc";

const run = {
  cuid: "run-1",
  status: "completed",
  trigger: "manual",
  createdAt: "2026-12-11T10:00:00.000Z",
  startedAt: "2026-12-11T10:00:05.000Z",
  finishedAt: "2026-12-11T10:04:00.000Z",
  stopReason: null,
  blockReason: null,
  errorMessage: null,
  isComplete: true,
  cancelRequestedAt: null,
  options: { maxPages: 100, renderJavascript: false, excludePaths: [] },
};

const lights = {
  run: { runId: "run-1", startedAt: "2026-12-11T10:00:05.000Z" },
  counts: { pages: 3, red: 1, yellow: 1, green: 1 },
  pages: [
    {
      url: "https://beispiel-studio.de/kontakt",
      pageId: "p1",
      light: "red",
      target: { keyword: "kontakt", place: "Jena" },
      suggestion: null,
      open: ["title"],
      history: ["red"],
    },
  ],
};

const empty = { run: null, counts: lights.counts, pages: [] };

const stub = (name: string, text: string) => ({
  [name]: { render: () => vue.h("div", text) },
});

const render = async (props: Record<string, unknown>, list: object) =>
  textOf(
    await renderPageComponent(
      "app/components/app/AuditLights.vue",
      {
        projectId: "p",
        runs: [run],
        runsState: "ready",
        schedule: null,
        baseUrl: "https://beispiel-studio.de/",
        startDisabled: false,
        ...props,
      },
      {
        globals: {
          useRhListLabels: () => ({}),
          useSectionResource: async () => ({
            data: vue.ref(list),
            status: vue.ref("success"),
            refresh: async () => {},
          }),
        },
        components: {
          ...stub("AppWebsiteCheckStartpage", "Startseite-Checkliste"),
          ...stub("AppWebsiteCheckHistorySheet", ""),
          ...stub("AppWebsiteCheckLight", ""),
          ...stub("AppWebsiteCheckDots", ""),
          RhListTable: {
            props: ["rows"],
            render() {
              return vue.h(
                "div",
                (this as { rows: Array<{ page: string }> }).rows.map((row) =>
                  vue.h("p", row.page),
                ),
              );
            },
          },
        },
      },
    ),
  );

describe("AuditLights", () => {
  it("shows the last run, the tiles, the checklist and the pages", async () => {
    const text = await render({}, lights);
    expect(text).toContain("Letzter Lauf");
    expect(text).toContain("Manuell");
    expect(text).toContain("Lauf öffnen");
    expect(text).toContain("Seiten geprüft");
    expect(text).toContain("Startseite-Checkliste");
    expect(text).toContain("/kontakt");
  });

  it("names the day of the run that has no lights and the next run", async () => {
    const text = await render(
      {
        schedule: {
          enabled: true,
          frequency: "weekly",
          nextRunAt: "2026-12-18T03:00:00.000Z",
        },
      },
      empty,
    );
    expect(text).toContain("Der Lauf vom 11.12.2026 hat noch keine Ampeln.");
    expect(text).toContain("Nächster geplanter Lauf am 18.12.2026");
    expect(text).toContain("Audit starten");
    expect(text).toContain("Startseite-Checkliste");
    expect(text).not.toContain("Seiten geprüft");
  });

  it("leaves out the next run line without a schedule", async () => {
    const text = await render({}, empty);
    expect(text).not.toContain("Nächster geplanter Lauf");
  });

  it("shows the empty card without any run", async () => {
    const text = await render({ runs: [] }, empty);
    expect(text).toContain("Noch kein Site-Audit");
    expect(text).toContain("Ersten Audit starten");
    expect(text).toContain("Startseite-Checkliste");
    expect(text).not.toContain("keine Ampeln");
  });

  it("shows the runs error when the runs list failed", async () => {
    const text = await render({ runsState: "failed" }, lights);
    expect(text).toContain("Die Audits ließen sich nicht laden.");
    expect(text).not.toContain("Letzter Lauf");
  });
});
