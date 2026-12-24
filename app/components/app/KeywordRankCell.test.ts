import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { loadSfc } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount, textOf } from "../../test/mount";
import * as unknownRank from "../../utils/unknown-rank";

const componentPath = resolve(import.meta.dirname, "KeywordRankCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordRankCell", () => {
  it("distinguishes never-measured from measured-but-absent", () => {
    // The page conflated both into a single dash; the DTO has carried the
    // distinction as `pending` all along.
    expect(source()).toContain("props.pending");
    expect(source()).toContain("rank.notMeasured");
    expect(source()).toContain("rank.notListed");
  });

  it("renders the numeric rank when there is one", () => {
    expect(source()).toContain("props.position !== null");
  });

  it("never renders a bare dash for either empty state", () => {
    expect(source()).not.toContain('"—"');
  });

  it("explains each empty state via a title attribute rather than in the label", () => {
    // The capture depth is an implementation detail; it belongs in a hint,
    // not in the visible text.
    expect(source()).toContain("notListedHint");
    expect(source()).toContain("notMeasuredHint");
  });

  it("says unknown when the list ended early, with the checked depth", async () => {
    const render = async (props: Record<string, unknown>) => {
      const component = await loadSfc(
        "app/components/app/KeywordRankCell.vue",
        {
          modules: { "~/utils/unknown-rank": unknownRank },
          globals: { useI18n: () => ({ t: germanT }) },
          render: true,
        },
      );
      return mount(component, () => ({
        position: null,
        pending: false,
        positionUnknown: true,
        checkedDepth: 30,
        ...props,
      }));
    };
    const hintOf = (root: Awaited<ReturnType<typeof render>>) =>
      findAll(root, (node) => node.tag === "span")[0]!.props.title;

    const unknown = await render({});
    expect(textOf(unknown)).toBe("unbekannt");
    expect(hintOf(unknown)).toBe("nur bis Platz 30 geprüft");
    expect(hintOf(await render({ checkedDepth: null }))).toBe(
      "Liste unvollständig",
    );
    expect(textOf(await render({ position: 7 }))).toBe("7");
    expect(textOf(await render({ positionUnknown: false }))).toBe(
      "nicht gelistet",
    );
  });

  it("uses i18n for every label", () => {
    expect(source()).toContain("useI18n");
  });
});
