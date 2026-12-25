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
      'CMD ["sh", "-c", "node_modules/.bin/tsx server/db/migrate.ts && exec node .output/server/index.mjs"]',
    );
  });

  // Corepack fetches pnpm from registry.npmjs.org for the `node` user on the
  // first call in every new container, so a start that needs pnpm fails
  // wherever the registry is unreachable (RANKH-124).
  it("starts without a package manager", () => {
    const instructions = runtimeStage
      .split("\n")
      .filter((line) => /^(RUN|CMD|ENTRYPOINT|HEALTHCHECK)\b/.test(line));

    expect(instructions.length).toBeGreaterThan(0);
    for (const line of instructions) {
      expect(line).not.toMatch(/\b(pnpm|corepack|npx|npm)\b/);
    }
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

/* The `environment` of one service, in either compose syntax, read as text:
   no YAML parser is a dependency of this project. */
function serviceEnvironment(compose: string, service: string) {
  const block =
    compose.split(`\n  ${service}:\n`)[1]?.split(/\n {0,2}(?=\S)/)[0] ?? "";
  const environment =
    block.split("\n    environment:\n")[1]?.split(/\n {0,4}(?=\S)/)[0] ?? "";
  return Object.fromEntries(
    [...environment.matchAll(/^ {6}(?:- )?([A-Z0-9_]+)(?:=|: )(.*)$/gm)].map(
      (match) => [match[1]!, match[2]!],
    ),
  );
}

describe("worker environment", () => {
  const mailVariables = [
    "NUXT_SMTP_HOST",
    "NUXT_SMTP_PORT",
    "NUXT_SMTP_USER",
    "NUXT_SMTP_PASS",
    "NUXT_SMTP_SECURE",
    "NUXT_MAIL_FROM",
  ];

  // The worker sends mails too, the ranking alerts among them. Without these
  // it falls back to a Mailpit on localhost, which no production container has.
  it.each(["docker-compose.coolify.yml", "docker-compose.prod.yml"])(
    "%s gives the worker the app's mail settings and no session secret",
    (composeFile) => {
      const compose = readFileSync(composeFile, "utf8");
      const app = serviceEnvironment(compose, "app");
      const worker = serviceEnvironment(compose, "worker");

      for (const name of mailVariables) {
        expect(app[name], `app ${name}`).toBeDefined();
        expect(worker[name], `worker ${name}`).toBe(app[name]);
      }
      expect(app.BETTER_AUTH_SECRET).toBeDefined();
      expect(worker.DATABASE_URL).toBeDefined();
      expect(worker).not.toHaveProperty("BETTER_AUTH_SECRET");
    },
  );
});

describe("legal page links", () => {
  it.each([...composeFiles, "docker-compose.coolify-dev.yml"])(
    "%s passes the imprint and privacy addresses to the app",
    (composeFile) => {
      const app = serviceEnvironment(readFileSync(composeFile, "utf8"), "app");

      expect(app.NUXT_PUBLIC_LEGAL_IMPRINT_URL).toBeDefined();
      expect(app.NUXT_PUBLIC_LEGAL_PRIVACY_URL).toBeDefined();
    },
  );
});

/* Service name -> its block, read as text from the top-level `services:`. */
function composeServices(compose: string) {
  const section = compose.split("\nservices:\n")[1]?.split(/\n(?=\S)/)[0] ?? "";
  return Object.fromEntries(
    section
      .split(/\n(?= {2}[a-z0-9_-]+:\n)/)
      .map((block) => [block.match(/^ {2}([a-z0-9_-]+):\n/)?.[1], block])
      .filter((entry): entry is [string, string] => Boolean(entry[0])),
  );
}

// A build on the test server is what overloaded it: the image comes from
// GHCR, built by docker-ci.yml for the deployed commit, and every service is
// capped so the stack cannot take the whole host.
describe("test environment on Coolify", () => {
  const compose = readFileSync("docker-compose.coolify-dev.yml", "utf8");
  const services = composeServices(compose);

  it("builds nothing on the server", () => {
    expect(compose).not.toMatch(/^\s*build:/m);
  });

  it("runs app and worker from the image of the deployed commit", () => {
    for (const name of ["app", "worker"]) {
      expect(services[name], name).toContain(
        '\n    image: "ghcr.io/czepter/rankheld-aio:sha-${SOURCE_COMMIT}"\n',
      );
    }
  });

  it("caps memory and CPU of every service, at most one CPU each", () => {
    expect(Object.keys(services)).toEqual(
      expect.arrayContaining(["timescaledb", "redis", "app", "worker"]),
    );
    for (const [name, block] of Object.entries(services)) {
      expect(block, `${name} mem_limit`).toMatch(/^ {4}mem_limit: \d+[mg]$/m);
      const cpus = block.match(/^ {4}cpus: ([\d.]+)$/m)?.[1];
      expect(cpus, `${name} cpus`).toBeDefined();
      expect(Number(cpus), `${name} cpus`).toBeGreaterThan(0);
      expect(Number(cpus), `${name} cpus`).toBeLessThanOrEqual(1);
    }
  });
});
