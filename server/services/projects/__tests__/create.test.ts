import { beforeEach, describe, expect, it, vi } from "vitest";

import { createProject, PROJECT_NAME_MAX } from "../create";

const mocks = vi.hoisted(() => ({
  insertProject: vi.fn(),
  getAccountTrackingSettings: vi.fn(async () => ({
    defaults: { locationCode: 2276, languageCode: "de" },
  })),
}));

vi.mock("#server/repositories/project.repo", () => ({
  insertProject: mocks.insertProject,
}));

vi.mock("#server/services/account/tracking-settings", () => ({
  getAccountTrackingSettings: mocks.getAccountTrackingSettings,
}));

describe("createProject name validation (N-4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.insertProject.mockImplementation(
      async (row: { cuid: string; name: string; rootUrl: string }) => [row],
    );
  });

  it("rejects project names longer than PROJECT_NAME_MAX with 400", async () => {
    await expect(
      createProject("user-1", {
        rootUrl: "https://example.com",
        name: "A".repeat(121),
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.insertProject).not.toHaveBeenCalled();
  });

  it("accepts a project name up to PROJECT_NAME_MAX characters", async () => {
    const exact = "B".repeat(PROJECT_NAME_MAX);
    const result = await createProject("user-1", {
      rootUrl: "https://example.com",
      name: exact,
    });
    expect(result.project.name).toBe(exact);
    expect(mocks.insertProject).toHaveBeenCalledTimes(1);
  });
});
