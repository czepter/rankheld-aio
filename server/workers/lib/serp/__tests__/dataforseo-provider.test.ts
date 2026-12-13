import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataForSeoSerpProvider } from "../dataforseo";

const readyTasksPayload = {
  tasks: [
    {
      id: "outer-task-id",
      result: [
        {
          id: "ready-1",
          tag: "run-abc:42",
          endpoint: "/v3/serp/google/organic/task_get/advanced/ready-1",
        },
        {
          id: "ready-2",
          tag: "run-abc:43",
          endpoint: "/v3/serp/google/organic/task_get/advanced/ready-2",
        },
        { id: "", tag: "run-abc:44" },
      ],
    },
  ],
};

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    status: ok ? 200 : 500,
    statusText: ok ? "OK" : "Error",
    json: async () => body,
  } as Response;
}

describe("DataForSeoSerpProvider — tasks_ready / task_get", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";
    fetchMock = vi.fn(async () => jsonResponse(readyTasksPayload));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetchReadySerpTasks GETs the SERP tasks_ready endpoint and skips entries with no id", async () => {
    const provider = new DataForSeoSerpProvider();
    const ready = await provider.fetchReadySerpTasks();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/serp/google/organic/tasks_ready",
      expect.objectContaining({ method: "GET" }),
    );
    expect(ready).toEqual([
      { id: "ready-1", tag: "run-abc:42" },
      { id: "ready-2", tag: "run-abc:43" },
    ]);
  });

  it("fetchReadyVolumeTasks GETs the volume tasks_ready endpoint", async () => {
    const provider = new DataForSeoSerpProvider();
    await provider.fetchReadyVolumeTasks();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/tasks_ready",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("fetchSerpTaskResult GETs task_get/advanced/{id}", async () => {
    const provider = new DataForSeoSerpProvider();
    await provider.fetchSerpTaskResult("abc-123");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/serp/google/organic/task_get/advanced/abc-123",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("fetchVolumeTaskResult GETs task_get/{id} (no /advanced/ segment)", async () => {
    const provider = new DataForSeoSerpProvider();
    await provider.fetchVolumeTaskResult("vol-456");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/task_get/vol-456",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("throws when a GET call is not ok", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
    const provider = new DataForSeoSerpProvider();
    await expect(provider.fetchReadySerpTasks()).rejects.toThrow(/DataForSEO/);
  });
});

describe("DataForSeoSerpProvider.enqueue — aligned return", () => {
  it("returns one entry per input, null where DataForSEO omitted an id", async () => {
    const payload = {
      tasks: [{ id: "id-1" }, { id: "" }, { id: "id-3" }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(payload)),
    );
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";

    const provider = new DataForSeoSerpProvider();
    const result = await provider.enqueue([
      {
        keyword: "a",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        depth: 20,
        tag: "t:1",
      },
      {
        keyword: "b",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        depth: 20,
        tag: "t:2",
      },
      {
        keyword: "c",
        locationCode: 1,
        languageCode: "de",
        device: "desktop",
        depth: 20,
        tag: "t:3",
      },
    ]);

    expect(result).toEqual([
      { providerTaskId: "id-1", costUsd: null },
      { providerTaskId: null, costUsd: null },
      { providerTaskId: "id-3", costUsd: null },
    ]);
    vi.unstubAllGlobals();
  });
});

describe("DataForSeoSerpProvider.enqueue — tasks the provider refused", () => {
  const input = (tag: string) => ({
    keyword: tag,
    locationCode: 1,
    languageCode: "de",
    device: "desktop" as const,
    depth: 20,
    tag,
  });

  it("reports a task with a failing status_code as rejected, whatever its id or cost says", async () => {
    const payload = {
      status_code: 20000,
      tasks: [
        { id: "id-1", status_code: 20100, cost: 0.0018 },
        { id: "id-2", status_code: 40210, status_message: "Payment", cost: 0 },
        { id: "id-3", status_code: 40501, cost: 0 },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(payload)),
    );
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";

    const result = await new DataForSeoSerpProvider().enqueue([
      input("t:1"),
      input("t:2"),
      input("t:3"),
    ]);

    expect(result).toEqual([
      { providerTaskId: "id-1", costUsd: 0.0018 },
      { providerTaskId: null, costUsd: null, rejectedStatusCode: 40210 },
      { providerTaskId: null, costUsd: null, rejectedStatusCode: 40501 },
    ]);
    vi.unstubAllGlobals();
  });

  it("posts no volume task for a group the provider refused", async () => {
    const payload = {
      status_code: 20000,
      tasks: [
        { id: "vol-1", status_code: 20100, cost: 0.06 },
        { id: "vol-2", status_code: 40210, cost: 0 },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(payload)),
    );
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";

    const tasks = await new DataForSeoSerpProvider().enqueueVolume([
      { keyword: "a", locationCode: 1, languageCode: "de" },
      { keyword: "b", locationCode: 2, languageCode: "de" },
    ]);

    expect(tasks.map((task) => task.providerTaskId)).toEqual(["vol-1"]);
    vi.unstubAllGlobals();
  });

  it("tells the detailed volume post which group was refused and with which code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          status_code: 20000,
          tasks: [
            { id: "vol-1", status_code: 20100, cost: 0.06 },
            { id: "vol-2", status_code: 40210, cost: 0 },
          ],
        }),
      ),
    );
    process.env.DATAFORSEO_LOGIN = "user";
    process.env.DATAFORSEO_PASSWORD = "pass";
    process.env.DATAFORSEO_BASE_URL = "https://api.dataforseo.com";

    const { tasks, rejected } =
      await new DataForSeoSerpProvider().enqueueVolumeDetailed([
        { keyword: "a", locationCode: 1, languageCode: "de" },
        { keyword: "b", locationCode: 2, languageCode: "de" },
      ]);

    expect(tasks).toHaveLength(1);
    expect(rejected).toEqual([
      {
        locationCode: 2,
        languageCode: "de",
        keywords: ["b"],
        statusCode: 40210,
      },
    ]);
    vi.unstubAllGlobals();
  });
});
