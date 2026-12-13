import { z } from "zod";
import {
  getAdminStats,
  getDataForSeoStatus,
  listAdminUsers,
} from "#server/services/admin/stats";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

/** "christian@gmail.com" -> "c***@gmail.com". Non-email input -> "***". */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain || !local) return "***";
  const head = local.slice(0, 1);
  return `${head}***@${domain}`;
}

export const adminGetStatsDef: ToolDef<Record<string, never>> = {
  name: "admin_get_stats",
  description: "System stats: user counts (total/verified/signups today).",
  inputSchema: z.object({}),
  outputSchema: z.object({
    totalUsers: z.number(),
    verifiedUsers: z.number(),
    signupsToday: z.number(),
  }),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run() {
    return getAdminStats();
  },
};

const usersInput = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
  reveal_emails: z.boolean().optional(),
  confirmToken: z.string().optional(),
});

export const adminListUsersDef: ToolDef<z.infer<typeof usersInput>> = {
  name: "admin_list_users",
  description:
    "List users (paginated). Emails masked by default; reveal_emails:true returns full emails and requires a confirmToken.",
  inputSchema: usersInput,
  outputSchema: z.object({
    users: z.array(z.any()),
    total: z.number(),
    page: z.number(),
    pageSize: z.number(),
  }),
  destructive: true, // reveal_emails is a destructive-PII read; wrapper gates it
  annotations: { destructiveHint: true },
  async run({ input }) {
    const { rows, total, page, pageSize } = await listAdminUsers({
      page: input.page,
      pageSize: input.pageSize,
    });
    const reveal = input.reveal_emails === true;
    return {
      users: rows.map((u) => ({
        ...u,
        email: reveal ? u.email : maskEmail(u.email),
      })),
      total,
      page,
      pageSize,
    };
  },
};

export const adminDataForSeoStatusDef: ToolDef<Record<string, never>> = {
  name: "admin_dataforseo_status",
  description:
    "DataForSEO usage status: what the provider billed (today/month) and the daily trend, plus this month's breakdown by feature and by project (charged amounts), the actual provider cost and the margin.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    today: z.number(),
    month: z.number(),
    trend: z.array(z.object({ date: z.string(), cost: z.number() })),
    byFeature: z.array(
      z.object({
        feature: z.string(),
        actualUsd: z.number(),
        chargedUsd: z.number(),
        marginUsd: z.number(),
      }),
    ),
    byProject: z.array(
      z.object({
        projectCuid: z.string().nullable(),
        name: z.string().nullable(),
        deleted: z.boolean(),
        chargedUsd: z.number(),
      }),
    ),
    actualUsd: z.number(),
    marginUsd: z.number(),
  }),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run() {
    return getDataForSeoStatus();
  },
};
