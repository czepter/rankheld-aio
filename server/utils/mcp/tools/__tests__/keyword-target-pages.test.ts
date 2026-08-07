import { describe, expect, it, vi } from "vitest";

import { rankheldSetKeywordTargetPage } from "../keyword-target-pages";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:keyword:write" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP keyword target page tool", () => {
  it("sets a keyword target page through the repository", async () => {
    const repo = {
      setKeywordTargetPageForUser: vi.fn(async () => ({
        keywordQuery: { id: "kw_1", query: "hochzeitsfotograf jena" },
        targetPage: { id: "page_1", url: "https://example.com/jena/" },
        targetStatus: "ok" as const,
      })),
    };

    await expect(
      rankheldSetKeywordTargetPage(
        {
          project_cuid: "project_1",
          keyword_query: "hochzeitsfotograf jena",
          target_page_cuid: "page_1",
        },
        auth,
        repo,
      ),
    ).resolves.toEqual({
      keywordQuery: { id: "kw_1", query: "hochzeitsfotograf jena" },
      targetPage: { id: "page_1", url: "https://example.com/jena/" },
      targetStatus: "ok",
    });

    expect(repo.setKeywordTargetPageForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_1",
      keywordQueryCuidOrText: "hochzeitsfotograf jena",
      targetPageCuid: "page_1",
    });
  });

  it("trims string inputs and prefers keyword_query_cuid when both keyword fields are present", async () => {
    const repo = {
      setKeywordTargetPageForUser: vi.fn(async () => ({
        keywordQuery: { id: "kw_1", query: "hochzeitsfotograf jena" },
        targetPage: { id: "page_1", url: "https://example.com/jena/" },
        targetStatus: "ok" as const,
      })),
    };

    await rankheldSetKeywordTargetPage(
      {
        project_cuid: " project_1 ",
        keyword_query: "hochzeitsfotograf jena",
        keyword_query_cuid: " kw_1 ",
        target_page_cuid: " page_1 ",
      },
      auth,
      repo,
    );

    expect(repo.setKeywordTargetPageForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_1",
      keywordQueryCuidOrText: "kw_1",
      targetPageCuid: "page_1",
    });
  });

  it("requires either keyword_query or keyword_query_cuid", async () => {
    const repo = { setKeywordTargetPageForUser: vi.fn() };

    await expect(
      rankheldSetKeywordTargetPage(
        {
          project_cuid: "project_1",
          target_page_cuid: "page_1",
        },
        auth,
        repo,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it.each([
    ["project_cuid", { project_cuid: 123 }],
    ["target_page_cuid", { target_page_cuid: false }],
    ["keyword_query", { keyword_query: ["hochzeitsfotograf jena"] }],
    ["keyword_query_cuid", { keyword_query_cuid: { cuid: "kw_1" } }],
    ["project_cuid", { project_cuid: "   " }],
    ["target_page_cuid", { target_page_cuid: "" }],
    ["keyword_query", { keyword_query: "   " }],
    ["keyword_query_cuid", { keyword_query_cuid: "" }],
  ])(
    "rejects malformed %s before calling the repository",
    async (_name, patch) => {
      const repo = { setKeywordTargetPageForUser: vi.fn() };

      await expect(
        rankheldSetKeywordTargetPage(
          {
            project_cuid: "project_1",
            keyword_query: "hochzeitsfotograf jena",
            target_page_cuid: "page_1",
            ...patch,
          } as never,
          auth,
          repo,
        ),
      ).rejects.toMatchObject({ statusCode: 400 });

      expect(repo.setKeywordTargetPageForUser).not.toHaveBeenCalled();
    },
  );
});
