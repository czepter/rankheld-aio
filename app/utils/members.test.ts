import { describe, expect, it } from "vitest";

import {
  initialsOf,
  looksLikeEmail,
  openInvitations,
  type Invitation,
} from "./members";

const NOW = new Date("2026-12-21T12:00:00.000Z");

const invitation = (patch: Partial<Invitation>): Invitation => ({
  cuid: "i",
  email: "a@example.com",
  role: "viewer",
  status: "pending",
  expiresAt: "2026-12-27T09:00:00.000Z",
  createdAt: "2026-12-20T09:00:00.000Z",
  ...patch,
});

describe("openInvitations", () => {
  it("keeps open and expired ones and counts the days left", () => {
    const rows = openInvitations(
      [
        invitation({ cuid: "open" }),
        invitation({
          cuid: "gone",
          email: "b@example.com",
          status: "expired",
          expiresAt: "2026-12-15T09:00:00.000Z",
        }),
        invitation({ email: "c@example.com", status: "used" }),
        invitation({ email: "d@example.com", status: "revoked" }),
      ],
      [],
      NOW,
    );
    expect(rows.map((row) => [row.cuid, row.daysLeft])).toEqual([
      ["open", 6],
      ["gone", 0],
    ]);
  });

  it("shows one per address and none for somebody who has joined", () => {
    const rows = openInvitations(
      [
        invitation({ cuid: "newest" }),
        invitation({ cuid: "older", status: "expired" }),
        invitation({ email: "in@example.com", status: "expired" }),
      ],
      [{ email: "IN@example.com" }],
      NOW,
    );
    expect(rows.map((row) => row.cuid)).toEqual(["newest"]);
  });
});

describe("initialsOf", () => {
  it("takes first and last name, else two letters", () => {
    expect(initialsOf("Jana Maria Kraft")).toBe("JK");
    expect(initialsOf("Jana")).toBe("JA");
    expect(initialsOf("", "tom@example.com")).toBe("TO");
  });
});

describe("looksLikeEmail", () => {
  it("catches the typos", () => {
    expect(looksLikeEmail(" a@b.de ")).toBe(true);
    for (const value of ["", "a", "a@b", "a b@c.de"]) {
      expect(looksLikeEmail(value)).toBe(false);
    }
  });
});
