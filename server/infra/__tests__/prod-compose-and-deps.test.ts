import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { parseServerEnv } from "#server/infra/env";

const repoRoot = resolve(import.meta.dirname, "../../..");

type ComposeService = {
  networks?: string[];
  environment: string[];
};
type ComposeFile = {
  services: Record<string, ComposeService>;
  volumes: string[];
  networks: string[];
};

/**
 * Minimal Compose YAML extractor for top-level `services`, `volumes`, and
 * `networks` plus each service's `networks` and `environment` entries — avoids
 * adding a YAML parser dependency solely for tests.
 */
function loadCompose(filename: string): ComposeFile {
  const lines = readFileSync(resolve(repoRoot, filename), "utf8").split(
    /\r?\n/,
  );
  const result: ComposeFile = { services: {}, volumes: [], networks: [] };
  let topSection: "services" | "volumes" | "networks" | null = null;
  let currentService: string | null = null;
  let currentSubKey: "networks" | "environment" | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+#.*$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;

    const topMatch = /^(services|volumes|networks):\s*$/.exec(line);
    if (topMatch) {
      topSection = topMatch[1] as "services" | "volumes" | "networks";
      currentService = null;
      currentSubKey = null;
      continue;
    }

    if (/^[^\s]/.test(line)) {
      topSection = null;
      currentService = null;
      currentSubKey = null;
      continue;
    }

    if (topSection === "volumes" || topSection === "networks") {
      const m = /^ {2}([A-Za-z0-9_.-]+):/.exec(line);
      if (m) result[topSection].push(m[1]!);
      continue;
    }

    if (topSection === "services") {
      const svcMatch = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line);
      if (svcMatch) {
        currentService = svcMatch[1]!;
        result.services[currentService] = { environment: [] };
        currentSubKey = null;
        continue;
      }
      if (!currentService) continue;

      const subKeyMatch = /^ {4}([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
      if (subKeyMatch) {
        const key = subKeyMatch[1]!;
        const rest = subKeyMatch[2]!.trim();
        if (key === "networks") {
          currentSubKey = "networks";
          result.services[currentService]!.networks = [];
          if (rest.startsWith("[") && rest.endsWith("]")) {
            result.services[currentService]!.networks = rest
              .slice(1, -1)
              .split(",")
              .map((s) => s.trim().replace(/^["']|["']$/g, ""))
              .filter(Boolean);
            currentSubKey = null;
          }
        } else if (key === "environment") {
          currentSubKey = "environment";
        } else {
          currentSubKey = null;
        }
        continue;
      }

      if (currentSubKey === "networks") {
        const listItem = /^ {6}-\s+(.+)$/.exec(line);
        const mapKey = /^ {6}([A-Za-z0-9_.-]+):/.exec(line);
        const netName = (listItem?.[1] ?? mapKey?.[1])
          ?.trim()
          .replace(/^["']|["']$/g, "");
        if (netName) result.services[currentService]!.networks!.push(netName);
      } else if (currentSubKey === "environment") {
        const listItem = /^ {6}-\s+(.+)$/.exec(line);
        const mapItem = /^ {6}([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
        if (listItem) {
          result.services[currentService]!.environment.push(
            listItem[1]!.trim().replace(/^["']|["']$/g, ""),
          );
        } else if (mapItem) {
          result.services[currentService]!.environment.push(
            `${mapItem[1]!}=${mapItem[2]!.trim().replace(/^["']|["']$/g, "")}`,
          );
        }
      }
    }
  }
  return result;
}

function serviceNetworks(service: ComposeService | undefined): string[] {
  return service?.networks ?? ["default"];
}

describe("docker-compose.prod.yml credential hygiene", () => {
  it("does not hardcode database or Browserless credentials and requires env vars explicitly", () => {
    const prodCompose = readFileSync(
      resolve(repoRoot, "docker-compose.prod.yml"),
      "utf8",
    );

    expect(prodCompose).not.toMatch(/POSTGRES_PASSWORD:\s*app\b/);
    expect(prodCompose).not.toContain("postgres://app:app@");
    expect(prodCompose).not.toContain("rankheld-browserless-token");

    expect(prodCompose).toContain(
      "POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}",
    );
    expect(prodCompose).toContain(
      "TOKEN=${BROWSERLESS_TOKEN:?BROWSERLESS_TOKEN is required}",
    );
    expect(prodCompose).toContain(
      "BROWSERLESS_TOKEN: ${BROWSERLESS_TOKEN:?BROWSERLESS_TOKEN is required}",
    );
    expect(prodCompose).toContain(
      "postgres://${POSTGRES_USER:-app}:${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}@timescaledb:5432/${POSTGRES_DB:-app}",
    );
  });

  it("defines valid Compose networks, volumes, and cloudflared environment block (M-5)", () => {
    const prodCompose = readFileSync(
      resolve(repoRoot, "docker-compose.prod.yml"),
      "utf8",
    );

    // Top-level volumes and networks must be declared.
    expect(prodCompose).toMatch(/^volumes:\s*$/m);
    expect(prodCompose).toMatch(/^ {2}timescaledb_data:\s*$/m);
    expect(prodCompose).toMatch(/^ {2}redis_data:\s*$/m);
    expect(prodCompose).toMatch(/^ {2}serp_raw_data:\s*$/m);
    expect(prodCompose).toMatch(/^networks:\s*$/m);
    expect(prodCompose).toMatch(/^ {2}rankheld-network:\s*$/m);

    // Every service block must attach to its designated network(s), with
    // browserless isolated on browserless-network (N-2).
    const parsed = loadCompose("docker-compose.prod.yml");
    expect(parsed.volumes).toEqual(
      expect.arrayContaining([
        "timescaledb_data",
        "redis_data",
        "serp_raw_data",
      ]),
    );
    expect(parsed.networks).toEqual(
      expect.arrayContaining(["rankheld-network", "browserless-network"]),
    );

    expect(serviceNetworks(parsed.services.timescaledb)).toEqual([
      "rankheld-network",
    ]);
    expect(serviceNetworks(parsed.services.redis)).toEqual([
      "rankheld-network",
    ]);
    expect(serviceNetworks(parsed.services.cloudflared)).toEqual([
      "rankheld-network",
    ]);
    expect(serviceNetworks(parsed.services.browserless)).toEqual([
      "browserless-network",
    ]);
    expect(serviceNetworks(parsed.services.app)).toEqual(
      expect.arrayContaining(["rankheld-network", "browserless-network"]),
    );
    expect(serviceNetworks(parsed.services.worker)).toEqual(
      expect.arrayContaining(["rankheld-network", "browserless-network"]),
    );

    // cloudflared must use valid Compose `environment:` instead of invalid `env:`.
    expect(prodCompose).not.toMatch(/^\s+env:\s*$/m);
    expect(prodCompose).toMatch(
      /cloudflared:[\s\S]*?environment:\s*\n\s+TUNNEL_TOKEN:\s*\$\{TUNNEL_TOKEN:-\}/,
    );

    // TRUSTED_PROXY_COUNT is documented without altering its default (M-3).
    expect(prodCompose).toContain("TRUSTED_PROXY_COUNT");
  });

  it("isolates browserless onto browserless-network across all compose stacks while keeping app & worker reachable (N-2, M-2)", () => {
    for (const [file, backendNet] of [
      ["docker-compose.prod.yml", "rankheld-network"],
      ["docker-compose.yml", "rankheld-network"],
      ["docker-compose.coolify.yml", "default"],
      ["docker-compose.coolify-dev.yml", "default"],
    ] as const) {
      const compose = loadCompose(file);
      const browserlessNets = serviceNetworks(compose.services.browserless);
      const dbNets = serviceNetworks(compose.services.timescaledb);
      const redisNets = serviceNetworks(compose.services.redis);
      const appNets = serviceNetworks(compose.services.app);
      const workerNets = serviceNetworks(compose.services.worker);

      // Top-level networks must explicitly declare every referenced network,
      // including `default` in Coolify stacks so Compose config is explicit.
      expect(compose.networks, `${file} top-level networks`).toEqual(
        expect.arrayContaining([backendNet, "browserless-network"]),
      );

      // Browserless sits exclusively on browserless-network (never shares a net with DB or Redis)
      expect(browserlessNets, `${file} browserless`).toEqual([
        "browserless-network",
      ]);
      expect(dbNets, `${file} timescaledb`).not.toContain(
        "browserless-network",
      );
      expect(redisNets, `${file} redis`).not.toContain("browserless-network");

      // App and worker join both backend network and browserless-network
      expect(appNets, `${file} app`).toEqual(
        expect.arrayContaining([backendNet, "browserless-network"]),
      );
      expect(workerNets, `${file} worker`).toEqual(
        expect.arrayContaining([backendNet, "browserless-network"]),
      );
    }
  });

  it("keeps dev docker-compose.yml free of invalid non-hex GSC_TOKEN_ENC_KEY defaults (N-4)", () => {
    const devCompose = readFileSync(
      resolve(repoRoot, "docker-compose.yml"),
      "utf8",
    );
    expect(devCompose).not.toContain("dev-base64-gsc-key");
    expect(devCompose).toContain(
      "GSC_TOKEN_ENC_KEY: ${SERVICE_BASE64_GSC_TOKEN:-}",
    );
  });

  it("keeps Coolify SERVICE_* magic environment variables intact and boots fresh & upgraded installs", () => {
    const coolifyCompose = readFileSync(
      resolve(repoRoot, "docker-compose.coolify.yml"),
      "utf8",
    );

    expect(coolifyCompose).toContain("${SERVICE_PASSWORD_DB}");
    expect(coolifyCompose).toContain("${SERVICE_PASSWORD_BROWSERLESS}");
    expect(coolifyCompose).toContain("${SERVICE_BASE64_BETTER_AUTH}");

    // Fresh installs get a valid 64-hex key via SERVICE_HEX_64_GSCTOKEN while
    // upgraded installs keep their existing 64-hex key in SERVICE_BASE64_GSC_TOKEN
    // passed through GSC_TOKEN_ENC_KEY_LEGACY.
    const parsed = loadCompose("docker-compose.coolify.yml");
    for (const svc of ["app", "worker"] as const) {
      const env = parsed.services[svc]?.environment as string[];
      expect(env, svc).toContain(
        "GSC_TOKEN_ENC_KEY=${SERVICE_HEX_64_GSCTOKEN}",
      );
      expect(env, svc).toContain(
        "GSC_TOKEN_ENC_KEY_LEGACY=${SERVICE_BASE64_GSC_TOKEN}",
      );
    }

    const baseEnv = {
      DATABASE_URL: "postgres://app:pass@timescaledb:5432/app",
      REDIS_URL: "redis://redis:6379",
      BETTER_AUTH_URL: "https://aio.rankheld.de",
      BETTER_AUTH_SECRET: "secret-value",
    };

    // Fresh Coolify v4.0.0+ install: primary key is 64-hex, legacy env holds non-hex base64
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY: "a".repeat(64),
          GSC_TOKEN_ENC_KEY_LEGACY: "CoolifyBase64AutoValue+/",
        },
        "server",
      ),
    ).not.toThrow();

    // Fresh Coolify pre-v4.0.0 install: SERVICE_HEX_64 produces 128 hex chars
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY: "a".repeat(128),
          GSC_TOKEN_ENC_KEY_LEGACY: "CoolifyBase64AutoValue+/",
        },
        "server",
      ),
    ).not.toThrow();

    // Existing Coolify install: both primary (64- or 128-hex) and legacy (64-hex) are valid
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY: "b".repeat(128),
          GSC_TOKEN_ENC_KEY_LEGACY: "c".repeat(64),
        },
        "worker",
      ),
    ).not.toThrow();

    // Boot succeeds when GSC_TOKEN_ENC_KEY is unusable/unset but GSC_TOKEN_ENC_KEY_LEGACY is valid 64-hex
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY: "CoolifyBase64AutoValue+/",
          GSC_TOKEN_ENC_KEY_LEGACY: "d".repeat(64),
        },
        "server",
      ),
    ).not.toThrow();
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY_LEGACY: "d".repeat(64),
        },
        "server",
      ),
    ).not.toThrow();

    // Boot fails ONLY when at least one key var is set and NEITHER is usable
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY: "CoolifyBase64AutoValue+/",
        },
        "server",
      ),
    ).toThrow(/GSC_TOKEN_ENC_KEY/);
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY: "CoolifyBase64AutoValue+/",
          GSC_TOKEN_ENC_KEY_LEGACY: "AlsoNotHex==",
        },
        "server",
      ),
    ).toThrow(/GSC_TOKEN_ENC_KEY/);
    expect(() =>
      parseServerEnv(
        {
          ...baseEnv,
          GSC_TOKEN_ENC_KEY_LEGACY: "AlsoNotHex==",
        },
        "server",
      ),
    ).toThrow(/must be 64 or 128 hex characters/);
  });
});

describe("dependency security baselines", () => {
  it("pins nodemailer >= 10.1.4, node-forge >= 1.4.6, and drops obsolete ignoreGhsas", () => {
    const pkg = JSON.parse(
      readFileSync(resolve(repoRoot, "package.json"), "utf8"),
    ) as {
      dependencies: Record<string, string>;
      pnpm: {
        overrides: Record<string, string>;
        auditConfig: { ignoreGhsas: string[] };
      };
    };

    const parseMinSemver = (spec: string) => {
      const m = /(\d+)\.(\d+)\.(\d+)/.exec(spec);
      expect(m, `semver in ${spec}`).not.toBeNull();
      return [Number(m![1]), Number(m![2]), Number(m![3])] as const;
    };
    const isAtLeast = (
      actual: readonly [number, number, number],
      min: readonly [number, number, number],
    ) => {
      for (let i = 0; i < 3; i++) {
        if (actual[i]! !== min[i]!) return actual[i]! > min[i]!;
      }
      return true;
    };

    expect(
      isAtLeast(parseMinSemver(pkg.dependencies.nodemailer!), [10, 1, 4]),
    ).toBe(true);
    expect(
      isAtLeast(parseMinSemver(pkg.pnpm.overrides["node-forge"]!), [1, 4, 6]),
    ).toBe(true);

    expect(pkg.pnpm.auditConfig.ignoreGhsas).not.toContain(
      "GHSA-86w9-cpqp-85rv",
    );
    expect(pkg.pnpm.auditConfig.ignoreGhsas).not.toContain(
      "GHSA-vfj7-8cjw-p6xm",
    );

    // M-6: compatible same-major overrides for transitive advisories
    expect(
      isAtLeast(parseMinSemver(pkg.pnpm.overrides.hono!), [4, 13, 26]),
    ).toBe(true);
    expect(
      isAtLeast(
        parseMinSemver(pkg.pnpm.overrides["@hono/node-server"]!),
        [2, 1, 6],
      ),
    ).toBe(true);
    expect(isAtLeast(parseMinSemver(pkg.pnpm.overrides.qs!), [6, 16, 1])).toBe(
      true,
    );
    expect(
      isAtLeast(parseMinSemver(pkg.pnpm.overrides["fast-uri"]!), [4, 2, 3]),
    ).toBe(true);
    expect(
      isAtLeast(parseMinSemver(pkg.pnpm.overrides["ip-address"]!), [10, 7, 4]),
    ).toBe(true);
    expect(
      isAtLeast(parseMinSemver(pkg.pnpm.overrides["cron-parser"]!), [5, 10, 1]),
    ).toBe(true);
    expect(
      isAtLeast(
        parseMinSemver(pkg.pnpm.overrides["fast-xml-parser"]!),
        [5, 12, 1],
      ),
    ).toBe(true);

    // Remaining ignoreGhsas must stay strictly limited to the 6 documented
    // unfixable breaking-major transitive advisories (4 simple-git via
    // @nuxt/devtools, 2 domutils via mjml).
    expect(pkg.pnpm.auditConfig.ignoreGhsas).toEqual([
      "GHSA-v5rq-49vh-5v5c",
      "GHSA-x6jw-m9v5-85vh",
      "GHSA-g4wm-2vf7-vfgr",
      "GHSA-858h-whjf-mvg5",
      "GHSA-42h4-gpjh-8xhf",
      "GHSA-67qx-9g9r-35qr",
    ]);
  });
});
