import { describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";

const request = vi.fn();
const refresh = vi.fn();
const resources: Record<string, unknown> = {};

vi.stubGlobal("computed", computed);
vi.stubGlobal("$fetch", request);
vi.stubGlobal("useSectionResource", (_project: string, resource: string) => {
  resources[resource] ??= ref(null);
  return { data: resources[resource], refresh };
});

const { useUrlInspection } = await import("./useUrlInspection");

const pages = [{ id: "p1", url: "https://a.de/" }];

describe("useUrlInspection", () => {
  it("sends the page ids and reads the quota again", async () => {
    const results = [{ pageId: "p1", url: "https://a.de/", status: "ok" }];
    request.mockResolvedValueOnce({ results });
    const { inspect } = useUrlInspection("pr 1");

    await expect(inspect(pages)).resolves.toEqual(results);
    expect(request).toHaveBeenCalledWith(
      "/api/projects/pr%201/url-inspections",
      { method: "POST", body: { pageIds: ["p1"] } },
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("fails every page when the request fails", async () => {
    request.mockRejectedValueOnce(new Error("offline"));
    const { inspect } = useUrlInspection("p");

    await expect(inspect(pages)).resolves.toEqual([
      {
        pageId: "p1",
        url: "https://a.de/",
        status: "failed",
        messageKey: "urlInspection.failed",
      },
    ]);
  });

  it("tells missing, connected and refused connections apart", () => {
    const { connection } = useUrlInspection("p");
    const syncs = resources.syncs as { value: unknown };
    expect(connection.value).toEqual({ state: "unknown" });
    syncs.value = { property: null };
    expect(useUrlInspection("p").connection.value).toEqual({
      state: "missing",
    });
    syncs.value = {
      property: {
        propertyUrl: "https://a.de/",
        reauthRequiredAt: "2026-12-01",
      },
    };
    expect(useUrlInspection("p").connection.value).toEqual({
      state: "reauth",
      propertyUrl: "https://a.de/",
    });
  });
});
