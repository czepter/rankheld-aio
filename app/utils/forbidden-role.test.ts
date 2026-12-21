import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";
import {
  forbiddenCapability,
  forbiddenMessage,
  watchRoleRefusals,
} from "./forbidden-role";

const body = (capability: string) => ({
  data: { code: "forbidden_role", capability },
});

describe("forbidden_role", () => {
  it("is recognised only for that refusal", () => {
    expect(forbiddenCapability(403, body("project.write"))).toBe(
      "project.write",
    );
    expect(forbiddenCapability(404, body("project.write"))).toBeNull();
    expect(forbiddenCapability(403, { data: { code: "other" } })).toBeNull();
    expect(forbiddenCapability(403, body("nonsense"))).toBeNull();
    expect(forbiddenCapability(403, undefined)).toBeNull();
  });

  it("says who may do it", () => {
    expect(forbiddenMessage(germanT, "project.write")).toBe(
      "Nicht ausgeführt. Dazu brauchst du die Rolle Bearbeiter.",
    );
    expect(forbiddenMessage(germanT, "members.manage")).toBe(
      "Nicht ausgeführt. Das kann nur der Besitzer.",
    );
  });
});

describe("watchRoleRefusals", () => {
  async function ask(status: number, payload: string) {
    const refused: string[] = [];
    const watched = watchRoleRefusals(
      async () => new Response(payload, { status }),
      (capability) => refused.push(capability),
    );
    const response = await watched("/api/projects/p/notes");
    /* The caller still reads the body itself. */
    const text = await response.text();
    await new Promise((resolve) => setTimeout(resolve));
    return { refused, status: response.status, text };
  }

  it("reports the refusal and hands the answer on unread", async () => {
    const payload = JSON.stringify(body("project.spend"));
    expect(await ask(403, payload)).toEqual({
      refused: ["project.spend"],
      status: 403,
      text: payload,
    });
  });

  it("stays quiet for every other answer", async () => {
    expect((await ask(200, "{}")).refused).toEqual([]);
    expect((await ask(403, "not json")).refused).toEqual([]);
  });
});
