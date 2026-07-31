import { describe, expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";

describe("ServiceError", () => {
  it("carries a status code and message", () => {
    const error = new ServiceError(404, "Project not found");
    expect(error.statusCode).toBe(404);
    expect(error.message).toBe("Project not found");
  });

  it("is an Error subclass so instanceof and stack work", () => {
    const error = new ServiceError(400, "bad");
    expect(error).toBeInstanceOf(Error);
    expect(error.stack).toBeDefined();
    expect(error.name).toBe("ServiceError");
  });
});
