import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface DockerStage {
  name: string;
  base: string;
  instructions: string[];
}

const repoRoot = resolve(import.meta.dirname, "../..");

function parseDockerfileStages(source: string): DockerStage[] {
  const logicalLines: string[] = [];
  let buffer = "";

  for (const rawLine of source.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!buffer && (!trimmed || trimmed.startsWith("#"))) continue;

    if (trimmed.endsWith("\\")) {
      buffer += `${trimmed.slice(0, -1)} `;
    } else {
      logicalLines.push((buffer + trimmed).trim());
      buffer = "";
    }
  }
  if (buffer.trim()) {
    logicalLines.push(buffer.trim());
  }

  const stages: DockerStage[] = [];
  let current: DockerStage | null = null;

  for (const line of logicalLines) {
    const fromMatch = /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (fromMatch) {
      current = {
        base: fromMatch[1]!,
        name: fromMatch[2] ?? "",
        instructions: [],
      };
      stages.push(current);
      continue;
    }
    if (current) {
      current.instructions.push(line);
    }
  }

  return stages;
}

function getStage(stages: DockerStage[], name: string): DockerStage {
  const stage = stages.find((s) => s.name === name);
  expect(stage, `Dockerfile must define stage "${name}"`).toBeDefined();
  return stage!;
}

function getEffectiveInstructions(
  stages: DockerStage[],
  stageName: string,
): string[] {
  const stage = getStage(stages, stageName);
  const parent = stages.find((s) => s.name === stage.base);
  return parent
    ? [...getEffectiveInstructions(stages, parent.name), ...stage.instructions]
    : [...stage.instructions];
}

function extractRelativeImports(source: string): string[] {
  const matches = new Set<string>();
  const importRegex = /(?:from\s+|import\s*\(\s*)["'](\.\.?\/[^"']+)["']/g;
  for (const match of source.matchAll(importRegex)) {
    matches.add(match[1]!.replace(/^\.\//, ""));
  }
  return [...matches];
}

describe("Dockerfile runtime targets", () => {
  const dockerfile = readFileSync(resolve(repoRoot, "Dockerfile"), "utf8");
  const stages = parseDockerfileStages(dockerfile);

  it("defines deps, prod-deps, build, runtime-worker, runtime-app, and default runtime stages", () => {
    const names = stages.map((s) => s.name);
    expect(names).toEqual([
      "deps",
      "prod-deps",
      "build",
      "runtime-worker",
      "runtime-app",
      "runtime",
    ]);

    const prodDeps = getStage(stages, "prod-deps");
    expect(prodDeps.base).toBe("deps");
    expect(
      prodDeps.instructions.some((line) =>
        /^RUN\s+.*pnpm\s+prune\s+--prod\b/.test(line),
      ),
    ).toBe(true);
  });

  it("enforces the offline-boot invariant (RANKH-124): no package manager runs in any runtime* stage", () => {
    const runtimeStages = stages.filter((s) => s.name.startsWith("runtime"));
    expect(runtimeStages.map((s) => s.name)).toEqual([
      "runtime-worker",
      "runtime-app",
      "runtime",
    ]);

    const packageManagerPattern = /\b(pnpm|corepack|npm|npx)\b/i;

    for (const stage of runtimeStages) {
      for (const line of stage.instructions) {
        if (/^(RUN|CMD|ENTRYPOINT|HEALTHCHECK)\b/i.test(line)) {
          expect(
            line,
            `stage "${stage.name}" must not invoke a package manager: ${line}`,
          ).not.toMatch(packageManagerPattern);
        }
      }
    }
  });

  it("configures runtime-app with bundled migrations, Nuxt output, prod node_modules, and /api/health probe", () => {
    const runtimeApp = getStage(stages, "runtime-app");
    const joined = runtimeApp.instructions.join("\n");

    expect(joined).toContain(
      "COPY --from=prod-deps /app/node_modules ./node_modules",
    );
    expect(joined).toContain(
      "COPY --from=build /app/.output/public ./.output/public",
    );
    expect(joined).toContain(
      "COPY --from=build /app/.output/server/db/migrate.mjs ./.output/server/db/migrate.mjs",
    );
    expect(joined).toContain(
      "COPY --from=build /app/server/db/migrations/postgres ./server/db/migrations/postgres",
    );
    expect(joined).not.toContain(".output/server/workers");
    expect(joined).not.toContain(".output/lighthouse");
    expect(joined).toContain("SENTRY_RELEASE");
    expect(joined).toContain("/app/.data/serp-raw");
    expect(joined).toContain("EXPOSE 3000");
    expect(joined).toContain("USER node");

    const healthcheck = runtimeApp.instructions.find((line) =>
      /^HEALTHCHECK\b/i.test(line),
    );
    expect(healthcheck).toContain("/api/health");

    const cmd = runtimeApp.instructions.find((line) => /^CMD\b/i.test(line));
    expect(cmd).toContain("node .output/server/db/migrate.mjs");
    expect(cmd).toContain("exec node .output/server/index.mjs");
    expect(cmd).not.toContain("tsx");
  });

  it("configures runtime-worker without frontend assets or migrations and with heartbeat HEALTHCHECK", () => {
    const runtimeWorker = getStage(stages, "runtime-worker");
    const joined = runtimeWorker.instructions.join("\n");

    expect(joined).toContain(
      "COPY --from=prod-deps /app/node_modules ./node_modules",
    );
    expect(joined).toContain(
      "COPY --from=build /app/.output/server/workers ./.output/server/workers",
    );
    expect(joined).toContain(
      "COPY --from=build /app/.output/lighthouse ./.output/lighthouse",
    );
    expect(joined).not.toContain(".output/public");
    expect(joined).not.toContain("migrate.mjs");
    expect(joined).not.toContain("server/db/migrations/postgres");
    expect(joined).toContain("SENTRY_RELEASE");
    expect(joined).toContain("/app/.data/serp-raw");
    expect(joined).toContain("USER node");

    const healthcheck = runtimeWorker.instructions.find((line) =>
      /^HEALTHCHECK\b/i.test(line),
    );
    expect(healthcheck).toContain("/tmp/rankheld-worker-heartbeat");

    const cmd = runtimeWorker.instructions.find((line) => /^CMD\b/i.test(line));
    expect(cmd).toContain(".output/server/workers/index.mjs");
  });

  it("keeps the default runtime stage compatible with both app and worker commands", () => {
    const runtime = getStage(stages, "runtime");
    expect(runtime.base).toBe("runtime-app");

    const effective = getEffectiveInstructions(stages, "runtime").join("\n");
    expect(effective).toContain(
      "COPY --from=build /app/.output/server/db/migrate.mjs ./.output/server/db/migrate.mjs",
    );
    expect(effective).toContain(
      "COPY --from=build /app/server/db/migrations/postgres ./server/db/migrations/postgres",
    );
    expect(effective).toContain(
      "COPY --from=build /app/.output/server/workers ./.output/server/workers",
    );
    expect(effective).toContain(
      "COPY --from=build /app/.output/lighthouse ./.output/lighthouse",
    );
  });

  it("copies every local import from nuxt.config.ts into the build stage", () => {
    const nuxtConfig = readFileSync(
      resolve(repoRoot, "nuxt.config.ts"),
      "utf8",
    );
    const localImports = extractRelativeImports(nuxtConfig);
    expect(localImports.length).toBeGreaterThan(0);

    const buildStage = getStage(stages, "build");
    const copiedSources = buildStage.instructions
      .filter((line) => /^COPY\s+(?!--from=)/i.test(line))
      .flatMap((line) => {
        const tokens = line.replace(/^COPY\s+/i, "").split(/\s+/);
        return tokens.slice(0, -1).map((p) => p.replace(/^\.\//, ""));
      });

    for (const relPath of localImports) {
      const isCovered = copiedSources.some(
        (copied) => copied === relPath || relPath.startsWith(`${copied}/`),
      );
      expect(
        isCovered,
        `build stage must COPY "${relPath}" imported by nuxt.config.ts`,
      ).toBe(true);
    }
  });
});
