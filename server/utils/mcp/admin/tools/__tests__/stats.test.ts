/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

// Real shapes (see server/utils/admin-stats.ts, extracted from the existing
// admin endpoints): user rows use `role`/`emailVerified`/`bannedAt`, not the
// brief's assumed `plan`/`isAdmin`; listAdminUsers returns a paginated
// envelope (rows/total/page/pageSize), not a bare array; DataForSEO status
// is the internally-tracked spend summary (today/month/trend) — there is no
// live account "balance" call in this codebase.
vi.mock("#server/services/admin/stats", () => ({
  getAdminStats: vi
    .fn()
    .mockResolvedValue({ totalUsers: 42, verifiedUsers: 30, signupsToday: 2 }),
  listAdminUsers: vi.fn().mockResolvedValue({
    rows: [
      {
        id: "u1",
        name: "Christian",
        email: "christian@gmail.com",
        emailVerified: true,
        role: "admin",
        bannedAt: null,
        createdAt: new Date("2026-01-01T00:00:00Z").getTime(),
      },
    ],
    total: 1,
    page: 1,
    pageSize: 50,
  }),
  getDataForSeoStatus: vi
    .fn()
    .mockResolvedValue({ today: 1.5, month: 12.34, trend: [] }),
}));

import {
  adminGetStatsDef,
  adminListUsersDef,
  adminDataForSeoStatusDef,
  maskEmail,
} from "../stats";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("stats tools", () => {
  it("maskEmail masks the local part", () => {
    expect(maskEmail("christian@gmail.com")).toBe("c***@gmail.com");
  });

  it("admin_get_stats returns aggregate counts", async () => {
    const out = await adminGetStatsDef.run({ input: {}, ctx });
    expect(out).toEqual({ totalUsers: 42, verifiedUsers: 30, signupsToday: 2 });
  });

  it("admin_list_users masks emails by default", async () => {
    const out = (await adminListUsersDef.run({
      input: { page: 1, pageSize: 50 },
      ctx,
    })) as { users: Array<{ email: string }> };
    expect(out.users[0].email).toBe("c***@gmail.com");
  });

  it("admin_list_users is destructive when reveal_emails is used", () => {
    expect(adminListUsersDef.destructive).toBe(true);
  });

  it("admin_list_users reveals emails only when reveal_emails is true", async () => {
    const out = (await adminListUsersDef.run({
      input: { page: 1, pageSize: 50, reveal_emails: true },
      ctx,
    })) as { users: Array<{ email: string }> };
    expect(out.users[0].email).toBe("christian@gmail.com");
  });

  it("admin_dataforseo_status returns tracked spend usage", async () => {
    const out = await adminDataForSeoStatusDef.run({ input: {}, ctx });
    expect(out).toEqual({ today: 1.5, month: 12.34, trend: [] });
  });
});
