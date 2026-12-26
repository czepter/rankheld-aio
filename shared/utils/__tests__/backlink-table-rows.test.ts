import { describe, expect, it } from "vitest";

import {
  backlinkRowKey,
  sortBacklinkRows,
  uniqueBacklinkRows,
} from "../backlink-table-rows";
import type {
  BacklinkDomainRow,
  BacklinkLinkRow,
  BacklinkPageRow,
} from "../../types/backlink-tables";

const row = (id: string, value: number | string | null) => ({ id, value });
const ids = (rows: { id: string }[]) => rows.map((entry) => entry.id);

describe("sortBacklinkRows", () => {
  const rows = [
    row("a", 3),
    row("b", null),
    row("c", 1),
    row("d", 3),
    row("e", null),
    row("f", 2),
  ];

  it("sorts up and down with missing values last both ways", () => {
    expect(ids(sortBacklinkRows(rows, { key: "value", dir: "asc" }))).toEqual([
      "c",
      "f",
      "a",
      "d",
      "b",
      "e",
    ]);
    expect(ids(sortBacklinkRows(rows, { key: "value", dir: "desc" }))).toEqual([
      "a",
      "d",
      "f",
      "c",
      "b",
      "e",
    ]);
  });

  it("keeps the incoming order of equal values in both directions", () => {
    const ties = [row("x", 5), row("y", 5), row("z", 5)];
    for (const dir of ["asc", "desc"] as const) {
      expect(ids(sortBacklinkRows(ties, { key: "value", dir }))).toEqual([
        "x",
        "y",
        "z",
      ]);
    }
  });

  it("orders ISO dates as text", () => {
    const dates = [
      row("old", "2024-01-02T00:00:00Z"),
      row("new", "2026-12-01T00:00:00Z"),
      row("none", null),
    ];
    expect(ids(sortBacklinkRows(dates, { key: "value", dir: "desc" }))).toEqual(
      ["new", "old", "none"],
    );
  });

  it("keeps the order for an unknown key and leaves the input alone", () => {
    const input = [row("a", 2), row("b", 1)];
    expect(ids(sortBacklinkRows(input, { key: "nope", dir: "asc" }))).toEqual([
      "a",
      "b",
    ]);
    sortBacklinkRows(input, { key: "value", dir: "asc" });
    expect(ids(input)).toEqual(["a", "b"]);
  });
});

const link = (extra: Partial<BacklinkLinkRow> = {}): BacklinkLinkRow => ({
  sourceUrl: "https://blog.example/post",
  sourceUrlCut: false,
  sourceTitle: null,
  sourceDomain: "blog.example",
  sourceDomainKey: "blog.example",
  targetUrl: "https://example.org/",
  targetUrlCut: false,
  anchor: "a",
  nofollow: false,
  rel: [],
  isNew: null,
  isLost: null,
  isBroken: null,
  linksCount: null,
  domainLinks: null,
  linkAuthority: null,
  sourceDomainRank: null,
  spamScore: null,
  linkRank: null,
  firstSeen: null,
  lastSeen: null,
  ...extra,
});

describe("backlinkRowKey and uniqueBacklinkRows", () => {
  it("keys one link per domain by the domain, other links by their parts", () => {
    const perDomain = { mode: "one_per_domain" as const };
    expect(backlinkRowKey("links", perDomain, link())).toBe("blog.example");
    expect(backlinkRowKey("links", { mode: "all" }, link())).not.toBe(
      "blog.example",
    );
    /* The panel of one domain lists all its links, so they are keyed apart. */
    expect(
      backlinkRowKey(
        "links",
        { ...perDomain, sourceDomain: "blog.example" },
        link(),
      ),
    ).not.toBe("blog.example");
    expect(
      backlinkRowKey("links", { mode: "all" }, link({ sourceUrlCut: true })),
    ).toBeNull();
  });

  it("keys domains by name and pages by address unless it is cut", () => {
    expect(
      backlinkRowKey("referring_domains", {}, {
        domain: "a.example",
      } as BacklinkDomainRow),
    ).toBe("a.example");
    const page = { url: "https://example.org/a", urlCut: false };
    expect(backlinkRowKey("pages", {}, page as BacklinkPageRow)).toBe(
      "https://example.org/a",
    );
    expect(
      backlinkRowKey("broken_pages", {}, {
        ...page,
        urlCut: true,
      } as BacklinkPageRow),
    ).toBeNull();
  });

  it("drops a later repeat and keeps rows that cannot be told apart", () => {
    const rows = [
      link({ anchor: "1" }),
      link({ anchor: "2", sourceUrlCut: true }),
      link({ anchor: "3" }),
      link({ anchor: "4", sourceUrlCut: true }),
    ];
    const kept = uniqueBacklinkRows("links", { mode: "all" }, rows);
    expect(kept.map((entry) => entry.anchor)).toEqual(["1", "2", "3", "4"]);
    const perDomain = uniqueBacklinkRows(
      "links",
      { mode: "one_per_domain" },
      rows,
    );
    expect(perDomain.map((entry) => entry.anchor)).toEqual(["1"]);
  });
});
