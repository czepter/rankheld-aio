import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("auth session remember me", () => {
  it("does not make every session use the remember-me lifetime", () => {
    const source = read("server/utils/auth.ts");

    expect(source).not.toContain("REMEMBER_ME_MAX_AGE");
    expect(source).not.toContain("expiresIn: 60 * 60 * 24 * 400");
    expect(source).not.toContain("60 * 60 * 24 * 365 * 2");
  });
});
