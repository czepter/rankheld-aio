/* The remembered team per person, the filter and the sentences for errors. */
import { describe, expect, it } from "vitest";

import type { ProjectSummary } from "../composables/useProjectData";
import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import {
  chosenTeam,
  inTeam,
  teamErrorKey,
  teamPath,
  withChoice,
  type Team,
} from "./teams";

const team = (cuid: string): Team => ({
  cuid,
  name: cuid,
  role: "viewer",
  ownerName: "",
  memberCount: 2,
  propertyCount: 0,
});

describe("the remembered team", () => {
  const choices = withChoice(withChoice({}, "anna", "a"), "ben", "b");

  it("is each person's own", () => {
    const teams = [team("a"), team("b")];
    expect(chosenTeam(teams, choices, "anna")?.cuid).toBe("a");
    expect(chosenTeam(teams, choices, "ben")?.cuid).toBe("b");
    expect(chosenTeam(teams, choices, "cara")).toBeNull();
    expect(chosenTeam(teams, choices, null)).toBeNull();
  });

  it("falls back to all properties when the team is gone", () => {
    expect(chosenTeam([team("b")], choices, "anna")).toBeNull();
  });

  it("is forgotten when all properties are chosen", () => {
    expect(withChoice(choices, "anna", null)).toEqual({ ben: "b" });
  });

  it("keeps the few latest people only", () => {
    let many = {};
    for (let i = 0; i < 9; i += 1) many = withChoice(many, `u${i}`, "a");
    expect(Object.keys(many)).toEqual(["u4", "u5", "u6", "u7", "u8"]);
  });
});

describe("the property list", () => {
  const projects = [
    { id: "1", team: { cuid: "a", name: "a" } },
    { id: "2", team: null },
  ] as ProjectSummary[];

  it("is narrowed to the chosen team and whole without one", () => {
    expect(inTeam(projects, team("a")).map((p) => p.id)).toEqual(["1"]);
    expect(inTeam(projects, null).map((p) => p.id)).toEqual(["1", "2"]);
  });
});

describe("where 'Team' leads", () => {
  it("is the chosen team, else the only one, else the list", () => {
    expect(teamPath([team("a"), team("b")], team("b"))).toBe("/team/b");
    expect(teamPath([team("a")], null)).toBe("/team/a");
    expect(teamPath([team("a"), team("b")], null)).toBe("/team");
    expect(teamPath([], null)).toBe("/team");
  });
});

describe("error codes of the team API", () => {
  it.each([
    "team_not_found",
    "forbidden_role",
    "invalid_team_name",
    "team_limit",
    "invalid_property_count",
    "property_not_found",
    "member_not_found",
    "owner_cannot_leave",
    "already_member",
    "invitation_limit",
    "invitation_used",
  ])("has a sentence for %s in both languages", (code) => {
    expect(teamErrorKey(code)).toBe(`teams.error.${code}`);
    for (const messages of [de, en]) {
      expect(messages.teams.error).toHaveProperty(code);
    }
  });

  it("has one for everything else", () => {
    expect(teamErrorKey(null)).toBe("teams.error.failed");
    expect(teamErrorKey("unheard_of")).toBe("teams.error.failed");
  });
});
