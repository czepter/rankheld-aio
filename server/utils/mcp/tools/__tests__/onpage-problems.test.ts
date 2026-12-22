import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ONPAGE_PROBLEM_URLS_EXTERNAL_DATA_NOTICE,
  rankheldListOnpageProblemUrls,
} from "../onpage-problems";

const listOnpageProblemUrls = vi.hoisted(() => vi.fn());

vi.mock("#server/services/recommendations/onpage-problem-urls", () => ({
  listOnpageProblemUrls,
}));

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:analysis:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

const result = {
  problem: "notFound",
  basis: "live",
  computedAt: null,
  recommendation: null,
  total: 0,
  offset: 20,
  nextOffset: null,
  linkSources: { status: "no_audit", auditRunDate: null },
  urls: [],
};

describe("rankheld_list_onpage_problem_urls", () => {
  beforeEach(() => {
    listOnpageProblemUrls.mockReset();
    listOnpageProblemUrls.mockResolvedValue(result);
  });

  it("reads for the token's user and flags the data as external", async () => {
    const output = await rankheldListOnpageProblemUrls(
      { project_cuid: "proj_1", problem: "notFound", limit: 10, offset: 20 },
      auth,
    );

    expect(listOnpageProblemUrls).toHaveBeenCalledWith("user_1", "proj_1", {
      problem: "notFound",
      limit: 10,
      offset: 20,
    });
    expect(output).toEqual({
      externalDataNotice: ONPAGE_PROBLEM_URLS_EXTERNAL_DATA_NOTICE,
      ...result,
    });
  });

  it("passes the service's not-found error on", async () => {
    listOnpageProblemUrls.mockRejectedValue(
      Object.assign(new Error("Project not found"), { statusCode: 404 }),
    );

    await expect(
      rankheldListOnpageProblemUrls(
        { project_cuid: "other", problem: "httpError" },
        auth,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
