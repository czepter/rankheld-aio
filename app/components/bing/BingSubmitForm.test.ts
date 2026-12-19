/* The submit form: what would go is checked while typing, the button sends
   that, and a refusal is worded by its code. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import {
  click,
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
  typeInto,
  vModelText,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import type { BingQuotaAnswer } from "../../utils/bing-section";

const quota = (patch: Partial<BingQuotaAnswer> = {}): BingQuotaAnswer => ({
  remaining: 9870,
  limit: 10000,
  monthlyRemaining: null,
  submittedToday: 130,
  resetsAt: "2026-12-20T00:00:00.000Z",
  canSubmit: true,
  ...patch,
});

const preview = (patch: Record<string, unknown> = {}) => ({
  accepted: ["https://www.beispiel-studio.de/preise"],
  skipped: [
    { url: "https://mitbewerber-a.de/x", reason: "other_host" },
    { url: "https://www.beispiel-studio.de/preise", reason: "duplicate" },
  ],
  skippedCount: 2,
  quota: quota(),
  ...patch,
});

let Form: unknown;
const fetchMock = vi.fn();

beforeAll(async () => {
  Form = await loadSfc("app/components/bing/BingSubmitForm.vue", {
    render: true,
    globals: {
      computed: vue.computed,
      ref: vue.ref,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      $fetch: (...args: unknown[]) => {
        return fetchMock(...args);
      },
    },
    modules: {
      vue: { ...vue, vModelText },
      "@vueuse/core": {
        watchDebounced: (source: never, callback: never) =>
          vue.watch(source, callback),
      },
      "~/utils/bing-section": await import("../../utils/bing-section"),
      "~/utils/bing-crawl-view": await import("../../utils/bing-crawl-view"),
    },
  });
}, 30_000);

beforeEach(() => {
  fetchMock.mockReset();
});

const render = (
  props: { quota: BingQuotaAnswer | null },
  submitted = vi.fn(),
) =>
  mount(
    Form,
    () => ({ projectId: "p1", ...props, onSubmitted: submitted }),
    (app) => uiKit(app),
  );

const field = (root: ReturnType<typeof render>) =>
  findAll(root, (node) => node.tag === "textarea")[0]!;

const sendButton = (root: ReturnType<typeof render>) =>
  findAll(root, (node) => node.tag === "button")[0]!;

describe("BingSubmitForm", () => {
  it("checks the lines while typing and says what is ready and what is skipped", async () => {
    fetchMock.mockResolvedValue(preview());
    const root = render({ quota: quota() });

    expect(isDisabled(sendButton(root))).toBe(true);
    typeInto(
      field(root),
      "https://www.beispiel-studio.de/preise\nhttps://mitbewerber-a.de/x\n\nhttps://www.beispiel-studio.de/preise",
    );
    await settle();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/p1/bing/submissions",
      {
        method: "POST",
        body: {
          urls: [
            "https://www.beispiel-studio.de/preise",
            "https://mitbewerber-a.de/x",
            "https://www.beispiel-studio.de/preise",
          ],
          preview: true,
        },
      },
    );
    const text = textOf(root);
    expect(text).toContain("1 URLs bereit");
    expect(text).toContain("1 übersprungen: gehört nicht zu dieser Domain");
    expect(text).toContain("1 übersprungen: doppelt");
    expect(isDisabled(sendButton(root))).toBe(false);
  });

  it("sends the lines, clears the field and hands the new quota on", async () => {
    fetchMock.mockImplementation(
      async (_url: string, options: { body: { preview?: boolean } }) =>
        options.body.preview
          ? preview()
          : {
              sent: 1,
              skipped: [],
              skippedCount: 0,
              quota: quota({ remaining: 9869 }),
            },
    );
    const submitted = vi.fn();
    const root = render({ quota: quota() }, submitted);

    typeInto(field(root), "https://www.beispiel-studio.de/preise");
    await settle();
    click(root, "Bei Bing einreichen");
    await settle();

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/projects/p1/bing/submissions",
      {
        method: "POST",
        body: { urls: ["https://www.beispiel-studio.de/preise"] },
      },
    );
    expect(submitted).toHaveBeenCalledWith(quota({ remaining: 9869 }));
    expect(textOf(root)).toContain("1 URLs eingereicht.");
    expect(textOf(root)).not.toContain("URLs bereit");
  });

  it("holds the button back when more URLs are ready than the quota allows", async () => {
    fetchMock.mockResolvedValue(
      preview({
        accepted: [
          "https://www.beispiel-studio.de/a",
          "https://www.beispiel-studio.de/b",
        ],
        quota: quota({ remaining: 1 }),
      }),
    );
    const root = render({ quota: quota({ remaining: 1 }) });

    typeInto(
      field(root),
      "https://www.beispiel-studio.de/a\nhttps://www.beispiel-studio.de/b",
    );
    await settle();

    expect(textOf(root)).toContain(
      "Das Tageskontingent reicht nicht für diese URLs.",
    );
    expect(isDisabled(sendButton(root))).toBe(true);
  });

  it("says so and does not send when the account has no write access", async () => {
    fetchMock.mockResolvedValue(
      preview({ quota: quota({ canSubmit: false }) }),
    );
    const root = render({ quota: quota({ canSubmit: false }) });

    typeInto(field(root), "https://www.beispiel-studio.de/preise");
    await settle();

    expect(textOf(root)).toContain("Das Bing-Konto hat keine Schreibrechte.");
    expect(isDisabled(sendButton(root))).toBe(true);
  });

  it("words a refused submission by its code", async () => {
    fetchMock.mockImplementation(
      async (_url: string, options: { body: { preview?: boolean } }) => {
        if (options.body.preview) return preview();
        throw {
          statusCode: 409,
          data: { statusMessage: "bing_quota_exceeded" },
        };
      },
    );
    const root = render({ quota: quota() });

    typeInto(field(root), "https://www.beispiel-studio.de/preise");
    await settle();
    click(root, "Bei Bing einreichen");
    await settle();

    expect(textOf(root)).toContain(
      "Das Tageskontingent reicht nicht für diese URLs.",
    );
    expect(textOf(root)).not.toContain("eingereicht.");
  });

  it("says when the check itself failed", async () => {
    fetchMock.mockRejectedValue(new Error("boom"));
    const root = render({ quota: quota() });

    typeInto(field(root), "https://www.beispiel-studio.de/preise");
    await settle();

    expect(textOf(root)).toContain("Die Prüfung ist fehlgeschlagen.");
    expect(isDisabled(sendButton(root))).toBe(true);
  });
});
