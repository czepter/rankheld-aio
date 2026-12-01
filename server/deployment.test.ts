import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dockerfile = readFileSync("Dockerfile", "utf8");
const runtimeStage =
  dockerfile.split("FROM node:24-alpine AS runtime")[1] ?? "";
const composeFiles = [
  "docker-compose.yml",
  "docker-compose.prod.yml",
  "docker-compose.coolify.yml",
  "docker-compose.ci.yml",
];

describe("production Docker runtime", () => {
  it("can run database migrations from inside the final image", () => {
    expect(runtimeStage).toContain("RUN corepack enable");
    expect(runtimeStage).toMatch(
      /COPY --from=build \/app\/package\.json \.\/package\.json/,
    );
    expect(runtimeStage).toMatch(
      /COPY --from=build \/app\/server\/db\/migrate\.ts \.\/server\/db\/migrate\.ts/,
    );
    expect(runtimeStage).toMatch(
      /COPY --from=build \/app\/server\/db\/migrations\/postgres \.\/server\/db\/migrations\/postgres/,
    );
    expect(runtimeStage).toContain(
      'CMD ["sh", "-c", "pnpm run db:migrate && exec node .output/server/index.mjs"]',
    );
  });
});

describe("production Docker build stage", () => {
  const buildStage =
    dockerfile
      .split("FROM node:24-alpine AS build")[1]
      ?.split("FROM node:24-alpine AS runtime")[0] ?? "";
  /* Every source of a `COPY a b ./dest` from the build context. */
  const copied = [...buildStage.matchAll(/^COPY (?!--from)(.+)$/gm)].flatMap(
    (match) => match[1]!.trim().split(/\s+/).slice(0, -1),
  );
  const isCopied = (path: string) =>
    copied.some((source) => path === source || path.startsWith(`${source}/`));

  // CI's test job never builds the image, so a config import that the build
  // stage does not copy only shows up when the image is built for release.
  it("copies every local file nuxt.config.ts imports", () => {
    const config = readFileSync("nuxt.config.ts", "utf8");
    const localImports = [
      ...config.matchAll(/(?:from|import\()\s*["'](\.{1,2}\/[^"']+)["']/g),
    ].map((match) => match[1]!.replace(/^\.\//, ""));

    expect(copied).toContain("nuxt.config.ts");
    expect(localImports.length).toBeGreaterThan(0);
    for (const path of localImports) {
      expect(isCopied(path), `${path} is missing from the build stage`).toBe(
        true,
      );
    }
  });
});

describe("Browserless deployment image", () => {
  it.each(composeFiles)(
    "%s uses the current Browserless image for REST API endpoints",
    (composeFile) => {
      const compose = readFileSync(composeFile, "utf8");

      expect(compose).toContain("ghcr.io/browserless/chromium");
      expect(compose).not.toContain("browserless/chrome");
    },
  );
});
