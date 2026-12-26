/* RANKH-133 3, 4, 6, 8, 9: where the keyboard goes after an action on the AI
   visibility pages, the domain in the brand hint, and the sentences of the
   notice about AI searches waiting for a confirmation, per role. */
import { describe, expect, it, vi } from "vitest";

import { englishT, germanT } from "../test/locale-t";
import {
  brandDomain,
  draftAfterRemoving,
  firstSetupError,
  focusFirst,
  focusable,
  pendingNoticeKeys,
} from "./ai-visibility";

describe("focus targets", () => {
  it("focuses an element, or the root element of a component", () => {
    const element = { focus: vi.fn() };
    expect(focusable(element)).toBe(element);
    expect(focusable({ $el: element })).toBe(element);
    expect(focusable({ $el: { tagName: "#text" } })).toBeNull();
    expect(focusable(null)).toBeNull();
  });

  it("takes the first target that can take focus", () => {
    const menu = { focus: vi.fn() };
    const link = { focus: vi.fn() };
    expect(focusFirst(null, undefined, { $el: null }, menu, link)).toBe(true);
    expect(menu.focus).toHaveBeenCalledOnce();
    expect(link.focus).not.toHaveBeenCalled();
    expect(focusFirst(null, undefined)).toBe(false);
  });
});

describe("the first field the setup refuses", () => {
  const bounds = { min: 10, max: 500 };
  const fine = "Welcher Fotograf in Jena?";

  it("is the first question with an error, in the order of the form", () => {
    expect(
      firstSetupError(
        [
          { id: 1, text: fine },
          { id: 2, text: "  " },
          { id: 3, text: "zu kurz" },
        ],
        "",
        bounds,
      ),
    ).toEqual({ question: 2 });
    expect(
      firstSetupError([{ id: 4, text: "x".repeat(501) }], "Marke", bounds),
    ).toEqual({ question: 4 });
  });

  it("is the brand once every question is fine", () => {
    expect(firstSetupError([{ id: 1, text: fine }], " ", bounds)).toBe("brand");
    expect(firstSetupError([{ id: 1, text: fine }], "Marke", bounds)).toBe(
      null,
    );
  });
});

describe("the question that takes the focus after one is taken out", () => {
  it("is the one that moved into its place, else the new last one", () => {
    expect(draftAfterRemoving(["b", "c"], 0)).toBe("b");
    expect(draftAfterRemoving(["a", "b"], 2)).toBe("b");
    expect(draftAfterRemoving([], 0)).toBeNull();
  });
});

describe("the domain in the brand hint", () => {
  it.each([
    ["https://example.com", "example.com"],
    ["http://example.com/", "example.com"],
    ["sc-domain:example.com", "example.com"],
    ["example.com", "example.com"],
    ["", null],
    [null, null],
  ])("%j reads %j", (stored, shown) => {
    expect(brandDomain(stored)).toBe(shown);
  });
});

describe.each([
  [
    "de",
    germanT,
    {
      spender: "Gemini wartet auf deine Bestätigung",
      reader:
        "Gemini wartet auf Bestätigung durch einen Bearbeiter oder Besitzer",
      resume: "Setze zuerst eine Frage fort.",
      others: "Die bestätigten KI-Suchen laufen weiter.",
      nothing: "Bis dahin wird nichts geprüft und nichts berechnet.",
    },
  ],
  [
    "en",
    englishT,
    {
      spender: "Gemini is waiting for your confirmation",
      reader: "Gemini is waiting for confirmation by an editor or owner",
      resume: "Resume a question first.",
      others: "The confirmed AI searches keep running.",
      nothing: "Until then nothing is checked and nothing is charged.",
    },
  ],
] as const)("the waiting notice in %s", (_locale, t, copy) => {
  const say = (options: Parameters<typeof pendingNoticeKeys>[0]) => {
    const keys = pendingNoticeKeys(options);
    return [t(keys.title, { engines: "Gemini" }, 1), t(keys.text)];
  };

  it("asks whoever may spend to confirm", () => {
    expect(say({ canSpend: true, activeNow: 2, othersRun: true })).toEqual([
      copy.spender,
      copy.others,
    ]);
  });

  it("tells a reader who can confirm", () => {
    expect(say({ canSpend: false, activeNow: 2, othersRun: false })).toEqual([
      copy.reader,
      copy.nothing,
    ]);
  });

  it("says what to do first while every question is paused", () => {
    expect(say({ canSpend: true, activeNow: 0, othersRun: true })).toEqual([
      copy.spender,
      copy.resume,
    ]);
  });

  it("never tells a reader that searches run while every question is paused", () => {
    expect(say({ canSpend: false, activeNow: 0, othersRun: true })).toEqual([
      copy.reader,
      copy.nothing,
    ]);
  });
});
