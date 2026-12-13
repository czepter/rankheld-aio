import { describe, expect, it } from "vitest";

import { serializeCsv } from "../../utils/table-export";
import type {
  BacklinkDomainRow,
  BacklinkPageRow,
} from "../../types/backlink-tables";
import {
  backlinkLinksTable,
  type BacklinkLinkExportRow,
} from "../backlink-links";
import { backlinkReferringDomainsTable } from "../backlink-referring-domains";
import {
  backlinkBrokenPagesTable,
  backlinkPagesTable,
} from "../backlink-pages";

const header = (key: string) => key;

const link = (
  over: Partial<BacklinkLinkExportRow> = {},
): BacklinkLinkExportRow => ({
  sourceUrl: "https://blog.example.org/p",
  sourceUrlCut: false,
  sourceTitle: "A post",
  sourceDomain: "blog.example.org",
  sourceDomainKey: "blog.example.org",
  targetUrl: "https://example.com/",
  targetUrlCut: false,
  anchor: "anchor",
  nofollow: false,
  rel: [],
  isNew: false,
  isLost: false,
  isBroken: false,
  linksCount: 1,
  domainLinks: 1,
  linkAuthority: 30,
  sourceDomainRank: 50,
  spamScore: 5,
  linkRank: 20,
  firstSeen: "2025-01-02T03:04:05.000Z",
  lastSeen: null,
  flags: "",
  ...over,
});

describe("backlink export tables", () => {
  it("guards a foreign cell that starts like a formula and leaves markup literal", () => {
    const csv = serializeCsv(
      backlinkLinksTable.columns,
      [
        link({ anchor: '=HYPERLINK("http://evil")', sourceTitle: "+1" }),
        link({ anchor: "<img src=x onerror=alert(1)>" }),
      ],
      header,
    );
    expect(csv).toContain(`'=HYPERLINK(""http://evil"")`);
    expect(csv).toContain("'+1");
    expect(csv).toContain("<img src=x onerror=alert(1)>");
    expect(csv).not.toContain(",=HYPERLINK");
  });

  it("writes the full text, not the display cut", () => {
    const long = "a".repeat(500);
    const csv = serializeCsv(
      backlinkLinksTable.columns,
      [link({ anchor: long })],
      header,
    );
    expect(csv).toContain(long);
  });

  it("leaves a missing value empty and keeps a real 0", () => {
    const csv = serializeCsv(
      backlinkLinksTable.columns,
      [link({ spamScore: 0, linkAuthority: null })],
      header,
    );
    const [, line] = csv.replace("﻿", "").split("\r\n");
    const cells = line!.split(",");
    const keys = backlinkLinksTable.columns.map((c) => c.key);
    expect(cells[keys.indexOf("spamScore")]).toBe("0");
    expect(cells[keys.indexOf("linkAuthority")]).toBe("");
  });

  it("has no column the provider has no field for", () => {
    for (const table of [
      backlinkLinksTable,
      backlinkReferringDomainsTable,
      backlinkPagesTable,
      backlinkBrokenPagesTable,
    ]) {
      const keys = table.columns.map((c) => c.key);
      expect(keys).not.toContain("strongestDomain");
      expect(keys).not.toContain("targetRank");
    }
  });

  it("gives the fix list both statuses and the check date", () => {
    const row: BacklinkPageRow & {
      ownStatus: number | null;
      ownCheckedAt: string | null;
    } = {
      url: "https://example.com/gone",
      urlCut: false,
      providerStatus: 404,
      backlinks: 12,
      referringDomains: 5,
      rank: 3,
      brokenBacklinks: 12,
      firstSeen: null,
      ownStatus: 200,
      ownCheckedAt: "2026-12-01T10:00:00.000Z",
    };
    const csv = serializeCsv(backlinkBrokenPagesTable.columns, [row], header);
    expect(csv).toContain("https://example.com/gone");
    expect(csv).toContain("404");
    expect(csv).toContain("200");
    expect(csv).toContain("2026-12-01");
  });

  it("exports referring domains", () => {
    const row: BacklinkDomainRow = {
      domain: "=evil.test",
      domainKey: "=evil.test",
      backlinks: 14,
      referringPages: 3,
      rank: 40,
      spamScore: 0,
      firstSeen: null,
      brokenBacklinks: 0,
      brokenPages: null,
    };
    const csv = serializeCsv(
      backlinkReferringDomainsTable.columns,
      [row],
      header,
    );
    expect(csv).toContain("'=evil.test");
    expect(csv).toContain(",14,");
  });
});
