import { describe, it, expect } from "vitest";
import { stripSensitiveAuthQuery } from "../../../app/utils/sensitive-query";

describe("stripSensitiveAuthQuery", () => {
  it("strips password and email from query", () => {
    const result = stripSensitiveAuthQuery({
      email: "user@example.com",
      password: "secret-password",
      redirect: "/dashboard",
      tab: ["settings"],
    });

    expect(result).toEqual({
      redirect: "/dashboard",
      tab: ["settings"],
    });
  });

  it("returns an empty query if only sensitive keys present", () => {
    expect(stripSensitiveAuthQuery({ email: "user@example.com" })).toEqual({});
    expect(stripSensitiveAuthQuery({ password: "secret" })).toEqual({});
    expect(
      stripSensitiveAuthQuery({
        email: "user@example.com",
        password: "secret",
      }),
    ).toEqual({});
  });

  it("returns null if no sensitive keys present", () => {
    expect(
      stripSensitiveAuthQuery({
        redirect: "/dashboard",
        tab: "settings",
      }),
    ).toBeNull();
  });

  it("strips all sensitive key variants", () => {
    const result = stripSensitiveAuthQuery({
      email: "user@example.com",
      password: "pass123",
      pass: "pass456",
      currentPassword: "old",
      newPassword: "new",
      confirmPassword: "new",
      token_password: "token_pass",
      phone: "+1234567890",
      redirect: "/account",
    });

    expect(result).toEqual({ redirect: "/account" });
  });

  it("handles empty query", () => {
    expect(stripSensitiveAuthQuery({})).toBeNull();
  });
});
