import { describe, expect, it } from "vitest";

import { isRankheldSerpTag } from "../serp-task-tag";

describe("isRankheldSerpTag", () => {
  it.each(["run1:42", "ckx9a0:7"])("accepts %s", (tag) => {
    expect(isRankheldSerpTag(tag)).toBe(true);
  });

  it.each([
    "",
    "42",
    "run:abc",
    "a|b:1",
    "run:1:2",
    // The retired chain form: such a task must stay foreign, never become a
    // measurement of the day.
    "run:1:mq7",
    "run:1\nx",
  ])("rejects %j", (tag) => {
    expect(isRankheldSerpTag(tag)).toBe(false);
  });
});
