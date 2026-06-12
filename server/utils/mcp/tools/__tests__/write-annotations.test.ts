import { describe, expect, it, vi } from "vitest";

import { rankheldCreateAnnotation } from "../write-annotations";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:annotation:write" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP annotation write tools", () => {
  it("stores measures as performance annotations with linked targets", async () => {
    const repo = {
      createAnnotationForUser: vi.fn(async () => ({ cuid: "ann_1" })),
      findAnnotationByIdempotencyKey: vi.fn(async () => null),
    };

    await expect(
      rankheldCreateAnnotation(
        {
          project_cuid: "project_1",
          date: "2026-06-12",
          note: "Improve CWV on product pages",
          kind: "measure",
          status: "suggested",
          priority: "high",
          evidence: { metric: "lcp" },
          keywords: ["shop"],
          pages: ["/shop"],
          idempotency_key: "idem_1",
        },
        auth,
        repo,
      ),
    ).resolves.toEqual({ annotation: { cuid: "ann_1" }, idempotent: false });

    expect(repo.createAnnotationForUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_1",
        clientId: "client_1",
        kind: "measure",
        keywords: ["shop"],
        pages: ["/shop"],
      }),
    );
  });

  it("requires an idempotency key for measures", async () => {
    const repo = {
      createAnnotationForUser: vi.fn(),
      findAnnotationByIdempotencyKey: vi.fn(),
    };

    await expect(
      rankheldCreateAnnotation(
        {
          project_cuid: "project_1",
          date: "2026-06-12",
          note: "Improve CWV",
          kind: "measure",
        },
        auth,
        repo,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("returns existing annotations for repeated idempotency keys", async () => {
    const repo = {
      createAnnotationForUser: vi.fn(),
      findAnnotationByIdempotencyKey: vi.fn(async () => ({ cuid: "ann_old" })),
    };

    await expect(
      rankheldCreateAnnotation(
        {
          project_cuid: "project_1",
          date: "2026-06-12",
          note: "Improve CWV",
          kind: "measure",
          idempotency_key: "idem_1",
        },
        auth,
        repo,
      ),
    ).resolves.toEqual({ annotation: { cuid: "ann_old" }, idempotent: true });
    expect(repo.createAnnotationForUser).not.toHaveBeenCalled();
  });
});
