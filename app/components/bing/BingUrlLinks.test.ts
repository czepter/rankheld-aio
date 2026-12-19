/* The links to one page: asked when the row opens, more on request. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { click, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

let Links: unknown;
const fetchMock = vi.fn();

const answer = (patch: Record<string, unknown> = {}) => ({
  connected: true,
  reauthRequired: false,
  bingExcludedReason: null,
  url: "https://www.beispiel-studio.de/fotostudio",
  page: 0,
  totalPages: 1,
  links: [
    {
      url: "https://branchenbuch-jena.de/fotografen",
      anchorText: "Fotostudio Jena",
    },
    { url: "https://mitbewerber-a.de/partner", anchorText: null },
  ],
  ...patch,
});

beforeAll(async () => {
  Links = await loadSfc("app/components/bing/BingUrlLinks.vue", {
    render: true,
    globals: {
      ref: vue.ref,
      onMounted: vue.onMounted,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      $fetch: (...args: unknown[]) => fetchMock(...args),
    },
  });
}, 30_000);

beforeEach(() => {
  fetchMock.mockReset();
});

const render = () =>
  mount(
    Links,
    () => ({
      projectId: "p1",
      url: "https://www.beispiel-studio.de/fotostudio",
    }),
    (app) => uiKit(app),
  );

describe("BingUrlLinks", () => {
  it("asks for the page's links and lists them with their anchor text", async () => {
    fetchMock.mockResolvedValue(answer());
    const root = render();
    await settle();

    expect(fetchMock).toHaveBeenCalledWith("/api/projects/p1/bing/url-links", {
      query: { url: "https://www.beispiel-studio.de/fotostudio", page: 0 },
    });
    const text = textOf(root);
    expect(text).toContain("https://branchenbuch-jena.de/fotografen");
    expect(text).toContain("Fotostudio Jena");
    expect(text).toContain("https://mitbewerber-a.de/partner");
    expect(text).not.toContain("Weitere Links laden");
  });

  it("loads the next page and appends it", async () => {
    fetchMock.mockResolvedValueOnce(answer({ totalPages: 2 }));
    const root = render();
    await settle();

    fetchMock.mockResolvedValueOnce(
      answer({
        page: 1,
        totalPages: 2,
        links: [{ url: "https://dritte.de/x", anchorText: "x" }],
      }),
    );
    click(root, "Weitere Links laden");
    await settle();

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/projects/p1/bing/url-links",
      { query: { url: "https://www.beispiel-studio.de/fotostudio", page: 1 } },
    );
    const text = textOf(root);
    expect(text).toContain("https://branchenbuch-jena.de/fotografen");
    expect(text).toContain("https://dritte.de/x");
    expect(text).not.toContain("Weitere Links laden");
  });

  it("says so when Bing lists none and when the request fails", async () => {
    fetchMock.mockResolvedValueOnce(answer({ links: [] }));
    expect(
      textOf(
        await (async () => {
          const r = render();
          await settle();
          return r;
        })(),
      ),
    ).toContain("Bing meldet keine Links zu dieser Seite.");

    fetchMock.mockRejectedValueOnce(new Error("x"));
    const failed = render();
    await settle();
    expect(textOf(failed)).toContain("Die Links ließen sich nicht laden.");
  });
});
