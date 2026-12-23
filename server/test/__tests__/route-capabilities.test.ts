import { describe, expect, it } from "vitest";

import {
  ROUTE_CAPABILITIES,
  routeKeyFromFile,
} from "#server/test/route-capabilities";
import { CAPABILITIES } from "~~/shared/utils/project-capabilities";
import { TEAM_CAPABILITIES } from "~~/shared/utils/team-capabilities";

const files = Object.keys(
  import.meta.glob([
    "/server/api/projects/**/*.{get,post,put,patch,delete}.ts",
    "/server/api/invitations/**/*.{get,post,put,patch,delete}.ts",
    "/server/api/share/**/*.{get,post,put,patch,delete}.ts",
    "/server/api/teams/**/*.{get,post,put,patch,delete}.ts",
  ]),
).filter((file) => !file.includes("__tests__"));

describe("route capability registry", () => {
  it("has an entry for every route under server/api/projects, teams, invitations and share", () => {
    const keys = files.map(routeKeyFromFile).sort();
    const missing = keys.filter((key) => !(key in ROUTE_CAPABILITIES));
    expect(missing, "routes without a capability decision").toEqual([]);
  });

  it("has no entry for a route that no longer exists", () => {
    const keys = new Set(files.map(routeKeyFromFile));
    const stale = Object.keys(ROUTE_CAPABILITIES).filter(
      (key) => !keys.has(key as never),
    );
    expect(stale).toEqual([]);
  });

  it("only names capabilities that exist, and explains every exception", () => {
    for (const [key, access] of Object.entries(ROUTE_CAPABILITIES)) {
      if (access.capability === "none") {
        expect(access.reason.length, key).toBeGreaterThan(10);
      } else {
        // A team route asks the team door, every other route the project door.
        expect(
          key.includes(" /api/teams") ? TEAM_CAPABILITIES : CAPABILITIES,
          key,
        ).toContain(access.capability);
      }
    }
  });

  it("only leaves the capability out for routes without a project or team in the path", () => {
    for (const [key, access] of Object.entries(ROUTE_CAPABILITIES)) {
      if (access.capability === "none") {
        expect(key).not.toContain(":cuid");
        expect(key).not.toContain(":teamCuid");
      }
    }
  });
});
