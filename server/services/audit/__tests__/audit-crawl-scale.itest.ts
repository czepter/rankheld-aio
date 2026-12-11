/**
 * The limits the README gives for a worker while a 10,000-page run is on:
 * under 300 MB of added resident memory, an event loop delay under 200 ms at
 * the 99th percentile, and a page status check that still gets done.
 *
 * The full size takes minutes, so a normal run crawls 1,000 pages against the
 * same limits. `AUDIT_SCALE_PAGES=10000` runs it as the limits are stated.
 */
import { monitorEventLoopDelay } from "node:perf_hooks";

import { Queue, QueueEvents, Worker } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { afterAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { auditRuns } from "#server/db/schema.postgres";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { fakeSite, type Route, type Routes } from "#server/test/fake-site";
import { describeIntegration, truncateAll } from "#server/test/harness";

const google = vi.hoisted(() => ({ fetchSites: vi.fn() }));
vi.mock("#server/services/gsc/connections", () => google);

const queue = vi.hoisted(() => ({
  enqueueRun: vi.fn(async () => {}),
  removeRunJob: vi.fn(async () => {}),
  hasRunJob: vi.fn(async () => false),
}));
vi.mock("#server/services/audit/queue", () => queue);

/* The status check fetches the same invented site as the crawl. */
const outbound = vi.hoisted(() => ({
  fetch: null as null | ((url: string, options?: unknown) => unknown),
}));
vi.mock("#server/infra/outbound/safe-fetch", async (original) => ({
  ...(await original<object>()),
  safeFetch: (url: string, options?: unknown) => outbound.fetch!(url, options),
}));

const { runAudit } = await import("#server/services/audit/crawler");
const runs = await import("#server/services/audit/runs");
const { processPageStatusCheck } =
  await import("#server/workers/processors/page-status-check");

const PAGES = Number(process.env.AUDIT_SCALE_PAGES ?? 1_000);
const LINKS_PER_PAGE = 100;
const ORIGIN = "https://www.example.com";

/** Page `n` as HTML, written when it is asked for so none are kept. */
function pageAt(n: number): Route {
  const targets = new Set<number>();
  // Ten children make every page reachable; the rest are cross links.
  for (let child = 1; child <= 10; child += 1) targets.add(n * 10 + child);
  for (let step = 1; targets.size < LINKS_PER_PAGE; step += 1) {
    targets.add((n + step * 97) % PAGES);
  }
  const anchors = [...targets]
    .filter((target) => target < PAGES)
    .map((target) => `<a href="/p${target}">Page ${target}</a>`)
    .join("");
  const words = `Some words about page ${n}. `.repeat(60);
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>The title of page ${n}</title></head><body><h1>Page ${n}</h1><p>${words}</p>${anchors}</body></html>`,
  };
}

const routes = new Proxy({} as Routes, {
  get(_, href) {
    const { pathname } = new URL(String(href));
    if (pathname === "/") return pageAt(0);
    const match = /^\/p(\d+)$/.exec(pathname);
    return match ? pageAt(Number(match[1])) : undefined;
  },
});

const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
const probeName = `audit-scale-status-check-${Date.now()}`;

describeIntegration("a large crawl in the worker", () => {
  const probes = new Queue(probeName, { connection: redis });
  const events = new QueueEvents(probeName, {
    connection: redis.duplicate(),
  });
  const worker = new Worker(probeName, (job) => processPageStatusCheck(job), {
    connection: redis.duplicate(),
  });

  afterAll(async () => {
    await worker.close();
    await events.close();
    await probes.obliterate({ force: true });
    await probes.close();
    redis.disconnect();
  });

  it("stays inside its memory and event loop limits", async () => {
    await truncateAll();
    vi.stubEnv("BROWSERLESS_TOKEN", "");
    vi.stubEnv("BROWSERLESS_API_KEY", "");
    const userId = (await makeUser()).id;
    const project = await makeProject({ userId, rootUrl: `${ORIGIN}/` });
    await makeGscProperty({
      projectId: project.id,
      userId,
      propertyUrl: "sc-domain:example.com",
    });
    google.fetchSites.mockResolvedValue([
      { siteUrl: "sc-domain:example.com", verified: true },
    ]);
    const checked = await makePage({
      projectId: project.id,
      url: `${ORIGIN}/p5`,
    });
    const view = await runs.startAuditRun(
      userId,
      project.cuid,
      { maxPages: PAGES },
      { renderAvailable: false },
    );
    const [run] = await db
      .select()
      .from(auditRuns)
      .where(eq(auditRuns.cuid, view.cuid));
    const site = fakeSite(routes);
    outbound.fetch = site.fetch as never;
    await events.waitUntilReady();
    await worker.waitUntilReady();

    const baseline = process.memoryUsage.rss();
    let peak = baseline;
    const sample = () => {
      peak = Math.max(peak, process.memoryUsage.rss());
    };
    const sampler = setInterval(sample, 50);
    const delay = monitorEventLoopDelay({ resolution: 10 });
    delay.enable();
    const started = performance.now();

    // One status check, asked for once the crawl is well under way.
    let probe: Promise<number> | null = null;
    const askAfter = async () => {
      if (probe || site.requests.length < PAGES / 10) return;
      probe = (async () => {
        const asked = performance.now();
        const job = await probes.add("status-check", {
          pageId: checked.id,
          projectId: project.id,
        });
        await job.waitUntilFinished(events, 30_000);
        return performance.now() - asked;
      })();
      // Awaited below; until then a timeout must not count as unhandled.
      probe.catch(() => {});
    };

    const ended = await runAudit(run!.id, {
      fetch: site.fetch,
      waitForSlot: askAfter,
      sleep: async () => {},
      publish: async () => {},
    });
    const seconds = (performance.now() - started) / 1000;
    delay.disable();
    sample();
    clearInterval(sampler);
    const probeMs = await probe!;

    const [{ links }] = (await db.execute(
      sql`SELECT count(*)::int AS links FROM audit_links WHERE run_id = ${run!.id}`,
    )) as unknown as [{ links: number }];
    const addedMb = (peak - baseline) / 1024 / 1024;
    const p99 = delay.percentile(99) / 1e6;
    process.stdout.write(
      `[scale] crawl: ${PAGES} pages, ${links} links in ${seconds.toFixed(0)} s; added RSS ${addedMb.toFixed(0)} MB; event loop delay p99 ${p99.toFixed(0)} ms, max ${(delay.max / 1e6).toFixed(0)} ms; status check ${probeMs.toFixed(0)} ms\n`,
    );

    expect(ended).toMatchObject({ status: "completed", pagesCrawled: PAGES });
    expect(addedMb).toBeLessThan(300);
    expect(p99).toBeLessThan(200);
    expect(probeMs).toBeLessThan(30_000);
  }, 1_800_000);
});
