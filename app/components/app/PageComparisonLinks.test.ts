import { afterEach, describe, expect, it, vi } from "vitest";

import { perfectSignals } from "../../../shared/utils/__helpers__/page-comparison";
import {
  access,
  comparison,
  mountSection,
  page,
} from "../../test/page-comparison-details";
import { click, findAll, settle, textOf } from "../../test/mount";

afterEach(() => {
  access.spend = true;
  vi.unstubAllGlobals();
});

const read = (referringDomains: number, backlinks: number) => ({
  referringDomains,
  backlinks,
  referringPages: null,
  rank: null,
  spamScore: null,
  found: true,
  fetchedAt: "2026-12-14T09:00:00.000Z",
  cached: false,
  costUsd: 0.02,
  readCount: 1,
});

const quote = {
  expectedUsd: 0.07,
  maxUsd: 0.08,
  units: 3,
  pricesAsOf: "2026-12-12",
};

const server = (
  run: () => unknown = vi.fn(() => ({ pages: [], costUsd: 0.07 })),
) => ({
  run,
  answer: (url: string) =>
    url.endsWith("/estimate") ? quote : url.endsWith("/spend") ? null : run(),
});

const unread = () =>
  comparison([
    page(0, { signals: perfectSignals }),
    page(1, { signals: perfectSignals }),
    page(2, { signals: perfectSignals }),
  ]);

describe("AppPageComparisonLinks", () => {
  it("offers Backlinks laden with the price and no numbers before a read", async () => {
    const { answer } = server();
    const { text } = await mountSection(
      "PageComparisonLinks",
      { cmp: unread(), projectId: "proj" },
      answer,
    );
    expect(text()).toContain("Interne Links auf der Seite");
    expect(text()).toContain("Verweisende Domains zur Seite");
    expect(text()).toContain("Backlinks laden");
    expect(text()).toContain("0,08 $");
    expect(text()).not.toContain("Neu laden");
  });

  it("asks no price for someone who may not spend", async () => {
    access.spend = false;
    const { $fetch } = await mountSection(
      "PageComparisonLinks",
      { cmp: unread(), projectId: "proj" },
      server().answer,
    );
    await settle();
    expect(
      $fetch.mock.calls.filter(([url]) => url.endsWith("/estimate")),
    ).toEqual([]);
  });

  it("opens the cost bar under the row and runs with the shown ceiling", async () => {
    const { answer, run } = server();
    const { root, text, $fetch } = await mountSection(
      "PageComparisonLinks",
      { cmp: unread(), projectId: "proj", onReload: vi.fn() },
      answer,
    );
    click(root, "Backlinks laden 0,08 $");
    await settle();
    expect(text()).toContain("Kosten bestätigen");
    expect(text()).toContain("3 Seiten, üblich");
    expect(text()).toContain("0,07 $");
    expect(text()).toContain("höchstens");
    expect(text()).toContain("Preise vom 12.12.2026");
    expect(text()).toContain("Für höchstens 0,08 $ laden");

    click(root, "Für höchstens 0,08 $ laden");
    await settle();
    expect(run).toHaveBeenCalled();
    const runCall = $fetch.mock.calls.find(
      ([url, options]) =>
        url.endsWith("/backlinks") &&
        (options as { method?: string })?.method === "POST",
    )!;
    expect((runCall[1] as { body: unknown }).body).toEqual({
      refresh: false,
      maxCostUsd: 0.08,
    });
  });

  it("closes the bar on Abbrechen", async () => {
    const { answer } = server();
    const { root, text } = await mountSection(
      "PageComparisonLinks",
      { cmp: unread(), projectId: "proj" },
      answer,
    );
    click(root, "Backlinks laden 0,08 $");
    await settle();
    click(root, "Abbrechen");
    await settle();
    expect(text()).not.toContain("Kosten bestätigen");
  });

  it("shows the read state: date, Neu laden with price, both rows, best and bad", async () => {
    const { answer } = server();
    const cmp = comparison([
      page(0, { signals: perfectSignals, backlinks: read(12, 31) }),
      page(1, { signals: perfectSignals, backlinks: read(148, 2410) }),
      page(2, { signals: perfectSignals, backlinks: read(37, 390) }),
    ]);
    const { root, text } = await mountSection(
      "PageComparisonLinks",
      { cmp, projectId: "proj" },
      answer,
    );
    expect(text()).toContain("Backlinks vom 14.12.2026");
    expect(text()).toContain("Neu laden");
    expect(text()).toContain("Backlinks zur Seite");
    expect(text()).not.toContain("Backlinks laden");
    const cells = findAll(
      root,
      (node) => node.tag === "div" && textOf(node) === "12",
    );
    expect(
      cells.some((cell) => String(cell.props.class).includes("text-red")),
    ).toBe(true);
    const best = findAll(
      root,
      (node) => node.tag === "div" && textOf(node) === "148",
    );
    expect(
      best.some((cell) => String(cell.props.class).includes("font-medium")),
    ).toBe(true);
  });

  it("asks for a fresh read on Neu laden", async () => {
    const { answer } = server();
    const cmp = comparison([
      page(0, { signals: perfectSignals, backlinks: read(12, 31) }),
      page(1, { signals: perfectSignals, backlinks: read(148, 2410) }),
    ]);
    const { root, $fetch } = await mountSection(
      "PageComparisonLinks",
      { cmp, projectId: "proj" },
      answer,
    );
    click(root, "Neu laden 0,08 $");
    await settle();
    const bodies = $fetch.mock.calls
      .filter(([url]) => url.endsWith("/estimate"))
      .map(([, options]) => (options as { body: unknown }).body);
    expect(bodies.at(-1)).toEqual({ refresh: true });
  });

  it("opens the cost bar in the top bar when reloading, and names failed pages", async () => {
    const { answer } = server(
      vi.fn(() => ({
        pages: [{ slot: 1, backlinks: null, failure: "provider_timeout" }],
        costUsd: 0.02,
      })),
    );
    const cmp = comparison([
      page(0, { signals: perfectSignals, backlinks: read(12, 31) }),
      page(1, { signals: perfectSignals, backlinks: read(148, 2410) }),
    ]);
    const { root, text } = await mountSection(
      "PageComparisonLinks",
      { cmp, projectId: "proj", onReload: vi.fn() },
      answer,
    );
    click(root, "Neu laden 0,08 $");
    await settle();
    const bars = findAll(root, (node) =>
      textOf(node).startsWith("Kosten bestätigen"),
    );
    expect(bars.length).toBeGreaterThan(0);
    const top = findAll(root, (node) =>
      String(node.props.class ?? "").includes("basis-full"),
    );
    expect(top).toHaveLength(1);
    expect(textOf(top[0]!)).toContain("Kosten bestätigen");

    click(root, "Für höchstens 0,08 $ laden");
    await settle();
    expect(text()).toContain("Der Anbieter hat nicht geantwortet");
  });

  it("leaves the price off when amounts are hidden", async () => {
    const { text } = await mountSection(
      "PageComparisonLinks",
      { cmp: unread(), projectId: "proj" },
      (url) =>
        url.endsWith("/estimate")
          ? { ...quote, expectedUsd: null, maxUsd: null }
          : null,
    );
    expect(text()).toContain("Backlinks laden");
    expect(text()).not.toContain("$");
  });
});
