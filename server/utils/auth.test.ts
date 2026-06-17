import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("auth session remember me", () => {
  it("keeps remembered session cookies within the browser 400-day limit", () => {
    const source = read("server/utils/auth.ts");

    expect(source).toContain("const REMEMBER_ME_MAX_AGE = 60 * 60 * 24 * 400");
    expect(source).toContain("session: {");
    expect(source).toContain("expiresIn: REMEMBER_ME_MAX_AGE");
    expect(source).not.toContain("60 * 60 * 24 * 365 * 2");
  });
});
