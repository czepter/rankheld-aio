import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

import { INSPECTION_MESSAGE_KEYS } from "../../server/services/gsc/url-inspection-messages";

describe("urlInspection locale keys", () => {
  it("keeps de and en in step", () => {
    expect(Object.keys(de.urlInspection).sort()).toEqual(
      Object.keys(en.urlInspection).sort(),
    );
  });

  it("has a text for every messageKey the server sends", () => {
    for (const key of INSPECTION_MESSAGE_KEYS) {
      const name = key.replace("urlInspection.", "");
      expect(de.urlInspection).toHaveProperty(name);
      expect(en.urlInspection).toHaveProperty(name);
    }
  });
});
