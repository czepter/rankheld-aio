import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerRankheldPrompts(server: McpServer): void {
  server.registerPrompt(
    "analyze-seo-drop",
    {
      description:
        "Investigate a ranking/traffic drop for a project over a date range.",
      argsSchema: {
        project_cuid: z.string().min(1),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      },
    },
    ({ project_cuid, from, to }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Investigate the SEO performance drop for project ${project_cuid} between ` +
              `${from} and ${to}. Steps: (1) call rankheld_analyze_performance with focus="mixed" ` +
              `for that range; (2) call rankheld_get_annotation_timeline to see what changed; ` +
              `(3) summarize the biggest losers (queries and pages) and the most likely causes.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "weekly-performance-review",
    {
      description: "Produce a weekly performance review for a project.",
      argsSchema: { project_cuid: z.string().min(1) },
    },
    ({ project_cuid }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Produce a weekly performance review for project ${project_cuid}: call ` +
              `rankheld_analyze_performance for the last 7 days, rankheld_get_measure_board for ` +
              `open measures, and rankheld_list_sync_events for data freshness. Summarize wins, ` +
              `regressions, and recommended next measures.`,
          },
        },
      ],
    }),
  );
}
