import { z } from "zod";

/**
 * Body contract for POST /api/projects/[cuid]/bing/connect. `siteUrl` is the
 * verbatim string `GetUserSites` returned; the service checks it against the
 * live list, so it is never trusted on its own.
 */
export const bingConnectBodySchema = z
  .object({
    bingConnectionId: z.number().int().positive(),
    siteUrl: z.string().trim().min(1).max(2048),
    reconnect: z.boolean().optional(),
  })
  .strict();

export type BingConnectBody = z.infer<typeof bingConnectBodySchema>;
