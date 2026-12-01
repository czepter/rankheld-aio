/* A reload that fails after a date-range change must leave the tracking on the
   keyword page: Nuxt empties the data of a failed request. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { useKeywordDetailPage } from "./useKeywordDetailPage";
import { useLastDetail } from "./useKeywordRankings";

beforeEach(() => {
  for (const name of ["computed", "shallowRef", "watch"] as const) {
    vi.stubGlobal(name, vue[name]);
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
});

type Detail = { id: string; position: number };

const detailRequest = () => ({
  data: vue.shallowRef<Detail | null>(null),
  error: vue.shallowRef<{ statusCode: number } | undefined>(),
  status: vue.shallowRef("pending"),
});

/* In Nuxt's order: a failure sets the error, then empties the data. */
function fail(request: ReturnType<typeof detailRequest>, statusCode = 500) {
  request.error.value = { statusCode };
  request.data.value = null;
  request.status.value = "error";
}
function succeed(
  request: ReturnType<typeof detailRequest>,
  value: Detail | null,
) {
  request.data.value = value;
  request.error.value = undefined;
  request.status.value = "success";
}
/* A new key starts empty, without an error. */
function reload(request: ReturnType<typeof detailRequest>) {
  request.error.value = undefined;
  request.data.value = null;
  request.status.value = "pending";
}

describe("useLastDetail", () => {
  it("shows nothing while the first load runs or after it failed", () => {
    const request = detailRequest();
    const detail = useLastDetail(() => "a", request);

    expect(detail.value).toBeNull();
    fail(request);
    expect(detail.value).toBeNull();
  });

  it("keeps the last answer through a failed reload and takes the next one", () => {
    const request = detailRequest();
    const detail = useLastDetail(() => "a", request);
    succeed(request, { id: "a", position: 3 });

    reload(request);
    expect(detail.value?.position).toBe(3);
    fail(request);
    expect(detail.value?.position).toBe(3);
    reload(request);
    expect(detail.value?.position).toBe(3);

    succeed(request, { id: "a", position: 5 });
    expect(detail.value?.position).toBe(5);
  });

  it("never shows an answer for another id", () => {
    const request = detailRequest();
    const id = vue.ref("a");
    const detail = useLastDetail(() => id.value, request);
    succeed(request, { id: "a", position: 3 });

    id.value = "b";
    /* Nuxt may carry the old data while the new key loads. */
    request.status.value = "pending";
    expect(detail.value).toBeNull();
    fail(request);
    expect(detail.value).toBeNull();

    id.value = "";
    succeed(request, null);
    expect(detail.value).toBeNull();
  });

  it("drops the answer when the tracking is gone", () => {
    const request = detailRequest();
    const detail = useLastDetail(() => "a", request);
    succeed(request, { id: "a", position: 3 });

    fail(request, 404);
    expect(detail.value).toBeNull();
    reload(request);
    expect(detail.value).toBeNull();
    fail(request);
    expect(detail.value).toBeNull();
  });
});

describe("useKeywordDetailPage with failing lists", () => {
  type Request = {
    data: vue.ShallowRef<unknown>;
    error: vue.ShallowRef<unknown>;
  };

  function open(source: "gsc" | "tracked", routeId: string) {
    const requests = new Map<string, Request>();
    vi.stubGlobal("useRoute", () => ({ path: "/", query: {} }));
    vi.stubGlobal("useRequestHeaders", () => ({}));
    vi.stubGlobal("useAsyncData", (key: string | vue.Ref<string>) => {
      const name = vue.unref(key).split(":")[0]!;
      const request = {
        data: vue.shallowRef<unknown>(),
        error: vue.shallowRef<unknown>(),
      };
      requests.set(name, request);
      return request;
    });
    const page = useKeywordDetailPage("p1", source, routeId);
    const gsc = page.useGscDetail();
    return { page, gsc, requests };
  }

  const tracked = {
    keywords: [
      { id: "t1", keyword: "serp tool", active: true, device: "desktop" },
    ],
  };
  const queries = { queries: [{ id: "q1", query: "SERP Tool" }] };

  it("keeps the tracking of a query when both of its sources fail", () => {
    const { page, gsc, requests } = open("gsc", "q1");
    requests.get("detail-tracked")!.data.value = tracked;
    requests.get("detail-gsc-queries")!.data.value = queries;
    expect(page.trackedId.value).toBe("t1");

    for (const request of [
      requests.get("detail-tracked")!,
      requests.get("detail-gsc-queries")!,
      gsc as unknown as Request,
    ]) {
      request.error.value = { statusCode: 500 };
      request.data.value = null;
    }

    expect(page.keywordText.value).toBe("SERP Tool");
    expect(page.trackedRows.value).toHaveLength(1);
    expect(page.trackedId.value).toBe("t1");
  });

  it("keeps the other variants of a tracked keyword when their list fails", () => {
    const { page, requests } = open("tracked", "t1");
    requests.get("detail-tracked")!.data.value = tracked;
    expect(page.variants.value).toHaveLength(1);

    requests.get("detail-tracked")!.data.value = null;

    expect(page.keywordText.value).toBe("serp tool");
    expect(page.variants.value).toHaveLength(1);
  });

  it("starts empty when the lists never loaded", () => {
    const { page } = open("gsc", "q1");

    expect(page.keywordText.value).toBe("");
    expect(page.trackedId.value).toBe("");
  });
});

describe("the keyword view after a failed reload", () => {
  const view = readFileSync("app/components/app/KeywordDetailView.vue", "utf8");

  it("says that the shown tracking is the last one, except after a 404", () => {
    expect(view).toMatch(
      /const stale =\s*Boolean\(detail\.value\) &&\s*Boolean\(detailError\.value\) &&\s*statusOf\(detailError\.value\) !== 404;/,
    );
    expect(view).toContain(
      'list.push({ key: "trackingStale", retry: retryAll })',
    );
    expect(view).toContain(
      ':message="$t(`detail.keyword.errors.${failure.key}`)"',
    );
  });
});
