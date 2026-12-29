import type { H3Event } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../index.post";

const { getSessionMock, readBodyMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  readBodyMock: vi.fn(),
}));

vi.mock("h3", async () => {
  const actual = await vi.importActual<typeof import("h3")>("h3");
  return {
    ...actual,
    readBody: (...args: unknown[]) => readBodyMock(...args),
  };
});

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: (...args: unknown[]) => getSessionMock(...args),
    },
  },
}));

vi.mock("#server/repositories/project.repo", () => ({
  insertProject: vi.fn(),
}));

vi.mock("#server/services/account/tracking-settings", () => ({
  getAccountTrackingSettings: vi.fn(async () => ({
    defaults: { locationCode: 2276, languageCode: "de" },
  })),
}));

function makeEvent(): H3Event {
  return {
    headers: new Headers(),
  } as unknown as H3Event;
}

describe("POST /api/projects empty/non-object body handling (N-2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ user: { id: "user-1" } });
  });

  for (const [label, bodyValue] of [
    ["undefined (empty request body)", undefined],
    ["null", null],
    ["empty string", ""],
    ["array", []],
    ["empty object", {}],
  ] as const) {
    it(`returns 400 (not 500) when body is ${label}`, async () => {
      readBodyMock.mockResolvedValueOnce(bodyValue);

      await expect(handler(makeEvent())).rejects.toMatchObject({
        statusCode: 400,
        statusMessage: "rootUrl is required",
      });
    });
  }

  it("returns 400 when readBody rejects on malformed JSON", async () => {
    readBodyMock.mockRejectedValueOnce(new Error("Invalid JSON"));

    await expect(handler(makeEvent())).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: "rootUrl is required",
    });
  });
});
