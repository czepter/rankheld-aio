import { describe, expect, it, vi } from "vitest";

import {
  RECOMMENDATIONS_EXTERNAL_DATA_NOTICE,
  rankheldListRecommendations,
} from "../recommendations";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:analysis:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

const response = {
  computedAt: null,
  window: null,
  hasSearchConsole: false,
  rules: { fix: [], tidy: [] },
  cards: [],
  done: [],
};

describe("rankheld_list_recommendations", () => {
  it("reads for the token's user and flags the data as external", async () => {
    const repo = { getRecommendationsForUser: vi.fn(async () => response) };

    const result = await rankheldListRecommendations(
      { project_cuid: "proj_1" },
      auth,
      repo,
    );

    expect(repo.getRecommendationsForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "proj_1",
    });
    expect(result).toEqual({
      externalDataNotice: RECOMMENDATIONS_EXTERNAL_DATA_NOTICE,
      ...response,
    });
  });

  it("passes the repository's not-found error on", async () => {
    const repo = {
      getRecommendationsForUser: vi.fn(async () => {
        throw Object.assign(new Error("Project not found"), {
          statusCode: 404,
        });
      }),
    };

    await expect(
      rankheldListRecommendations({ project_cuid: "other" }, auth, repo),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
