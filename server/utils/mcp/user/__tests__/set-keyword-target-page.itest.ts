/**
 * `rankheld_set_keyword_target_page` as a client calls it: the dry run, then
 * the confirmed call. Outbound requests are replaced; everything else is real.
 */
import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  keywordQueries,
  pages,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { safeFetch } from "#server/infra/outbound/safe-fetch";
import {
  wrapTool,
  type ToolRunContext,
} from "#server/utils/mcp/sdk/tool-wrapper";
import { rankheldSetKeywordTargetPageDef } from "#server/utils/mcp/user/tools/context-keywords";
import { describeIntegration, withCleanDb } from "~~/server/test/harness";
import { seedIsolationWorld } from "~~/server/test/mcp-isolation-matrix";

vi.mock("#server/infra/outbound/safe-fetch", async (original) => ({
  ...(await original<typeof import("#server/infra/outbound/safe-fetch")>()),
  safeFetch: vi.fn(),
}));

const audit = { insert: async () => {} };
const KNOWN = "https://tenant-a1.example/landing";
const NEW = "https://www.tenant-a1.example/new";

/** Answers every outbound request with `status`; `null` means no answer. */
function siteAnswers(status: number | null) {
  vi.mocked(safeFetch).mockResolvedValue({
    finalStatus: status,
  } as Awaited<ReturnType<typeof safeFetch>>);
}

describeIntegration("rankheld_set_keyword_target_page", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (await withCleanDb(seedIsolationWorld)).userA;
    vi.mocked(safeFetch).mockReset();
    siteAnswers(200);
  });

  const ctx = (): ToolRunContext => ({
    principal: {
      kind: "user",
      userId,
      clientId: "client",
      scopes: ["rankheld:keyword:write"],
    },
    sessionId: "session",
    requestId: "request",
    secret: "secret",
    nowMs: () => 1_800_000_000_000,
  });

  const call = (input: Record<string, unknown>) =>
    wrapTool(rankheldSetKeywordTargetPageDef, { audit })(
      { project_cuid: "iso-project-A1", ...input },
      ctx(),
    );

  async function confirmed(input: Record<string, unknown>) {
    const first = await call(input);
    expect(first.isError, first.content[0]!.text).toBeFalsy();
    const { confirmToken } = first.structuredContent as {
      confirmToken: string;
    };
    return call({ ...input, confirmToken });
  }

  const pageByUrl = async (url: string) =>
    (await db.select().from(pages).where(eq(pages.url, url)))[0];
  const query = async () =>
    (
      await db
        .select()
        .from(keywordQueries)
        .where(eq(keywordQueries.cuid, "iso-query-A1"))
    )[0]!;
  const tracked = async () =>
    (
      await db
        .select()
        .from(trackedKeywords)
        .where(eq(trackedKeywords.cuid, "iso-tracked-A1"))
    )[0]!;

  it("sets a known page by its address without requesting it", async () => {
    const result = await confirmed({
      keyword_query_cuid: "iso-query-A1",
      target_page_url: KNOWN,
    });
    expect(result.isError, result.content[0]!.text).toBeFalsy();
    expect((await query()).targetPageId).toBe((await pageByUrl(KNOWN))!.id);
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("adds an unknown page only with the confirmed call", async () => {
    const input = {
      keyword_query: "tenant a1 keyword",
      target_page_url: NEW,
    };
    expect((await call(input)).structuredContent).toMatchObject({
      preview: { targetPage: { url: NEW, addsPage: true } },
    });
    expect(await pageByUrl(NEW)).toBeUndefined();

    const result = await confirmed(input);
    expect(result.isError, result.content[0]!.text).toBeFalsy();
    expect((await query()).targetPageId).toBe((await pageByUrl(NEW))!.id);
    expect(safeFetch).toHaveBeenCalledWith(
      NEW,
      expect.objectContaining({ maxRedirects: 0 }),
    );
  });

  it("sets the target page of a tracked keyword", async () => {
    const result = await confirmed({
      tracked_keyword_cuid: "iso-tracked-A1",
      target_page_url: NEW,
    });
    expect(result.isError, result.content[0]!.text).toBeFalsy();
    expect(await tracked()).toMatchObject({
      targetPageId: (await pageByUrl(NEW))!.id,
      targetPageUrl: NEW,
    });
  });

  it.each([
    [301, "redirects (status 301)"],
    [404, "answered with status 404"],
    [null, "could not be reached"],
  ])("refuses a page answering %s before confirming", async (status, text) => {
    siteAnswers(status);
    const result = await call({
      keyword_query_cuid: "iso-query-A1",
      target_page_url: NEW,
    });
    expect(result).toEqual({
      content: [{ type: "text", text: expect.stringContaining(text) }],
      isError: true,
    });
    expect(result.content[0]!.text).toContain(NEW);
    expect(await pageByUrl(NEW)).toBeUndefined();
  });

  it.each([
    [
      { target_page_url: "https://elsewhere.example/x" },
      '"https://elsewhere.example/x" is not a known page and not on the domain of this project.',
    ],
    [
      { target_page_url: "https://tenant-a1.example.evil.test/x" },
      '"https://tenant-a1.example.evil.test/x" is not a known page and not on the domain of this project.',
    ],
    [
      { target_page_url: "tenant-a1.example/x" },
      '"tenant-a1.example/x" is not an http or https address.',
    ],
    [
      { target_page_cuid: KNOWN },
      `"${KNOWN}" is an address, not a page cuid. Pass it as target_page_url.`,
    ],
    [
      { target_page_cuid: "nope" },
      "Target page not found in this project. Name it by its address with target_page_url.",
    ],
    [{}, "Pass exactly one of target_page_url or target_page_cuid."],
  ])("refuses %o before confirming", async (page, message) => {
    expect(await call({ keyword_query_cuid: "iso-query-A1", ...page })).toEqual(
      { content: [{ type: "text", text: message }], isError: true },
    );
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("names the keyword, not the project, when it is unknown", async () => {
    expect(
      await call({ keyword_query: "unknown", target_page_url: KNOWN }),
    ).toEqual({
      content: [
        { type: "text", text: "Keyword query not found in this project." },
      ],
      isError: true,
    });
  });
});
