import { describe, expect, it, vi } from "vitest";

import {
  rankheldGetAnnotationTimeline,
  rankheldGetMeasureBoard,
} from "../annotations";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:analysis:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP annotation read tools", () => {
  it("lists an annotation timeline through the repository", async () => {
    const repo = {
      listAnnotationTimelineForUser: vi.fn(async () => ({
        annotations: [{ cuid: "ann_1" }],
        nextCursor: "10",
      })),
      listMeasureBoardForUser: vi.fn(),
    };

    await expect(
      rankheldGetAnnotationTimeline(
        {
          project_cuid: "project_1",
          limit: 500,
          cursor: "20",
          kind: "measure",
        },
        auth,
        repo,
      ),
    ).resolves.toEqual({
      annotations: [{ cuid: "ann_1" }],
      nextCursor: "10",
    });

    expect(repo.listAnnotationTimelineForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_1",
      limit: 100,
      cursor: "20",
      kind: "measure",
    });
  });

  it("lists measures through the repository", async () => {
    const repo = {
      listAnnotationTimelineForUser: vi.fn(),
      listMeasureBoardForUser: vi.fn(async () => ({
        measures: [{ cuid: "measure_1" }],
      })),
    };

    await expect(
      rankheldGetMeasureBoard({ project_cuid: "project_1" }, auth, repo),
    ).resolves.toEqual({ measures: [{ cuid: "measure_1" }] });

    expect(repo.listMeasureBoardForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_1",
      limit: 100,
    });
  });

  it("requires a project CUID", async () => {
    const repo = {
      listAnnotationTimelineForUser: vi.fn(),
      listMeasureBoardForUser: vi.fn(),
    };

    await expect(
      rankheldGetAnnotationTimeline({ project_cuid: "" }, auth, repo),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
