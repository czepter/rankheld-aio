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
