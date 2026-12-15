import { describe, expect, it } from "vitest";

import { DE_STOP_WORDS } from "../stop-words-de";

const SPEC_LIST =
  "der die das den dem des ein eine einer einem einen eines und oder aber auch nicht nur noch schon sehr ist sind war waren wird werden wurde wurden hat haben hatte kann können muss müssen soll sollen will wir sie ihr ihre ihrem ihren ihrer ich du er es man mein dein sein unser euer mit von zu bei nach aus für auf an in im am um über unter vor durch gegen ohne bis als wie wenn dass weil damit";
const COMMON_GAPS =
  "alle kein keine keinen keinem keiner keines mehr worden sowie bzw deren denen gibt sei";

describe("DE_STOP_WORDS", () => {
  it("holds every word the spec lists", () => {
    const missing = SPEC_LIST.split(" ").filter(
      (word) => !DE_STOP_WORDS.has(word),
    );
    expect(missing).toEqual([]);
  });

  it("holds the other very frequent function words", () => {
    const missing = COMMON_GAPS.split(" ").filter(
      (word) => !DE_STOP_WORDS.has(word),
    );
    expect(missing).toEqual([]);
  });
});
