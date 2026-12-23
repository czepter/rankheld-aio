import { describe, expect, it } from "vitest";

import {
  CAPABILITIES,
  MEMBER_ROLES,
  ROLE_CAPABILITIES,
  roleHasCapability,
} from "~~/shared/utils/project-capabilities";

import type {
  Capability,
  ProjectRole,
} from "~~/shared/utils/project-capabilities";

/** The matrix of the ADR, written out independently of the implementation. */
const ADR_MATRIX: Record<ProjectRole, Capability[]> = {
  owner: [
    "project.read",
    "project.write",
    "project.spend",
    "google.connect",
    "members.manage",
    "share.manage",
    "project.delete",
    "project.mail",
  ],
  editor: ["project.read", "project.write", "project.spend"],
  viewer: ["project.read"],
};

describe("project capabilities", () => {
  it("matches the matrix of the ADR for every role and capability", () => {
    for (const role of Object.keys(ADR_MATRIX) as ProjectRole[]) {
      for (const capability of CAPABILITIES) {
        expect(
          roleHasCapability(role, capability),
          `${role} ${capability}`,
        ).toBe(ADR_MATRIX[role].includes(capability));
      }
    }
  });

  it("has a table row for the owner and each stored role, and nothing else", () => {
    expect(Object.keys(ROLE_CAPABILITIES).sort()).toEqual(
      ["owner", ...MEMBER_ROLES].sort(),
    );
  });

  it("never stores admin as a member role (it means the instance-wide role)", () => {
    expect(MEMBER_ROLES).not.toContain("admin");
  });

  it("gives only the owner the powers that stay with the owner", () => {
    for (const capability of [
      "google.connect",
      "members.manage",
      "share.manage",
      "project.delete",
      "project.mail",
    ] as const) {
      expect(roleHasCapability("editor", capability)).toBe(false);
      expect(roleHasCapability("viewer", capability)).toBe(false);
    }
  });
});
