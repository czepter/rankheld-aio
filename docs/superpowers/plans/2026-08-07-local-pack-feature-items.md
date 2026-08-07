# Local Pack Feature Items Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** local_pack SERP results (Google's local 3-pack) render as real entries in the feature block, instead of only showing the presence badge, and businesses without a captured website are no longer silently dropped.

**Architecture:** `parseFeatureItems` in the DataForSEO parser gains a local_pack-specific branch that treats each raw item as a single business (the shape DataForSEO actually returns — verified against official docs, DataForSEO's own blog post, and web search), instead of the generic nested-`items[]`-array branch it currently misapplies to local_pack. `toFeatureItem` gains a relaxed drop rule for local_pack (title or `cid` is enough, not just url/domain) and starts capturing `rating`/`phone`/`cid` generically. `SerpFeatureBlock.vue` renders the rating when present.

**Tech Stack:** Nuxt 4, TypeScript, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-08-07-local-pack-feature-items-design.md`

## Global Constraints

- `feature_items` (jsonb) needs no migration — new `SerpFeatureItem` fields are optional/nullable, existing rows are unaffected.
- Test commands: `npm run test:unit` (full), `npx vitest run --project unit <path>` (single file).
- Typecheck: `npm run typecheck`. Lint/format: `npm run lint`.
- German UI literals, English code comments and commit messages.
- No new i18n keys — the rating suffix (`★ 4.8 (112)`) is formatted data, not translated copy.
- `images`/`video`/`shopping`/`top_stories` are explicitly out of scope — they keep their current nested-`items[]` parsing unchanged; this plan does not re-verify their shape against DataForSEO.
- `buildFeatureOwnership` (`server/services/serp/ranking-shapes.ts:171-186`) is not touched — it already handles a domain-less item correctly (empty comparison string never matches a real domain, falls through to `"present"`).

---

### Task 1: Parser — correct local_pack extraction with rating/phone/cid

**Files:**
- Modify: `shared/types/serp-rankings.ts:53-63` (`SerpFeatureItem`)
- Modify: `server/workers/lib/serp/dataforseo.ts:96-178` (`toFeatureItem`, `parseFeatureItems`)
- Modify: `server/workers/lib/serp/__tests__/dataforseo.test.ts:249-568` (three existing tests currently test the wrong local_pack shape; new tests added)

**Interfaces:**
- Consumes: nothing from other tasks — self-contained.
- Produces: `SerpFeatureItem.rating: { value: number; votesCount: number } | null`, `.phone: string | null`, `.cid: string | null`. Task 2 reads `item.rating` in the template.

- [ ] **Step 1: Confirm the current tests actually test the wrong shape**

Run: `npx vitest run --project unit server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: PASS (5/5 in this area) — this confirms the tests are green today, which is the problem: they pin the wrong nested-array shape and give false confidence. The fix in later steps changes what shape is correct, which will make these exact tests fail once the parser changes — that's the point, not a regression.

- [ ] **Step 2: Extend `SerpFeatureItem`**

In `shared/types/serp-rankings.ts`, replace the type at lines 53-63:

```ts
export type SerpFeatureItem = {
  type: SerpFeatureFlag;
  rank: number | null;
  domain: string | null;
  url: string | null;
  title: string | null;
  /** The block's absolute position on the page, distinct from `rank` which is
   * the item's index inside its own block. Null on rows measured before this
   * was captured. */
  blockRankAbsolute: number | null;
  /** Google rating. Only ever populated for local_pack entries — DataForSEO
   * doesn't return this for other feature types. Both-or-nothing: a rating
   * without a vote count isn't a usable signal. */
  rating: { value: number; votesCount: number } | null;
  /** Only ever populated for local_pack entries. */
  phone: string | null;
  /** Google-defined client id, usable with the Google Reviews API. Only ever
   * populated for local_pack entries. */
  cid: string | null;
};
```

- [ ] **Step 3: Rewrite the three tests that currently pin the wrong local_pack shape**

In `server/workers/lib/serp/__tests__/dataforseo.test.ts`:

**3a.** Replace the test at line 249 (`"extracts feature items with position + owner for local_pack, images, video, shopping, top_stories"`) with two tests. First, drop `local_pack` from this one and rename it:

```ts
  it("extracts feature items with position + owner for images, video, shopping, top_stories", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "images",
                  items: [
                    {
                      title: "img1",
                      domain: "imgs.com",
                      url: "https://imgs.com/1",
                    },
                  ],
                },
                {
                  type: "video",
                  items: [
                    {
                      title: "vid1",
                      domain: "video.com",
                      url: "https://video.com/1",
                    },
                  ],
                },
                {
                  type: "shopping",
                  items: [
                    {
                      title: "buy it",
                      domain: "shop.com",
                      url: "https://shop.com/x",
                    },
                  ],
                },
                {
                  type: "top_stories",
                  items: [
                    {
                      title: "news",
                      domain: "news.com",
                      url: "https://news.com/a",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "images",
        rank: 1,
        domain: "imgs.com",
        url: "https://imgs.com/1",
        title: "img1",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "video",
        rank: 1,
        domain: "video.com",
        url: "https://video.com/1",
        title: "vid1",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "shopping",
        rank: 1,
        domain: "shop.com",
        url: "https://shop.com/x",
        title: "buy it",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "top_stories",
        rank: 1,
        domain: "news.com",
        url: "https://news.com/a",
        title: "news",
        blockRankAbsolute: null,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });

  // Decision record: local_pack does NOT nest its businesses inside a
  // wrapper item's items[] array the way images/video/shopping/top_stories
  // do. Verified against DataForSEO's official docs, their own blog post on
  // extracting local pack listings, and independent web search: each
  // business in the 3-pack is its own flat item with type "local_pack" and
  // its own rank_group (1, 2, 3), directly in the parent items[] array. The
  // previous test here used the wrong nested shape and passed anyway —
  // false confidence, not real coverage.
  it("extracts local_pack businesses as flat items, each carrying its own rank_group", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  rank_absolute: 3,
                  title: "Pizza Place",
                  domain: "pizzaplace.de",
                  url: "https://pizzaplace.de",
                },
                {
                  type: "local_pack",
                  rank_group: 2,
                  rank_absolute: 3,
                  title: "Other Pizza",
                  domain: "otherpizza.de",
                  url: "https://otherpizza.de",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "local_pack",
        rank: 1,
        domain: "pizzaplace.de",
        url: "https://pizzaplace.de",
        title: "Pizza Place",
        blockRankAbsolute: 3,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "local_pack",
        rank: 2,
        domain: "otherpizza.de",
        url: "https://otherpizza.de",
        title: "Other Pizza",
        blockRankAbsolute: 3,
        rating: null,
        phone: null,
        cid: null,
      },
    ]);
  });
```

**3b.** Replace the test at line 372 (`"stamps the block's rank_absolute onto every item the block produces, not just the first"`) — its premise ("one wrapper block, stamp its rank_absolute onto multiple children") is still correct for the still-nested types, so repurpose it to `images` instead of `local_pack`:

```ts
  it("stamps the block's rank_absolute onto every item the block produces, not just the first", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "images",
                  rank_absolute: 3,
                  items: [
                    { title: "img1", domain: "imgs.com", url: "https://imgs.com/1" },
                    { title: "img2", domain: "other.com", url: "https://other.com/2" },
                    { title: "img3", domain: "third.com", url: "https://third.com/3" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems.map((i) => i.blockRankAbsolute)).toEqual([
      3, 3, 3,
    ]);
  });
```

**3c.** Replace the test at line 542 (`"defaults blockRankAbsolute to null rather than inventing a value when the block carries no rank_absolute"`) — keep local_pack as the example, flip to the flat shape:

```ts
  it("defaults blockRankAbsolute to null rather than inventing a value when the item carries no rank_absolute", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  title: "Pizza Place",
                  domain: "pizzaplace.de",
                  url: "https://pizzaplace.de",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems[0]!.blockRankAbsolute).toBeNull();
  });
```

- [ ] **Step 4: Run the tests, confirm they fail**

Run: `npx vitest run --project unit server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: FAIL. The two flat-shape local_pack tests (3a's new test, 3c) fail because `parseFeatureItems` still falls into the generic nested-`items[]` branch for local_pack, sees no `rawItem.items` array on a flat business object, and returns `[]` — `result.featureItems` comes back missing the local_pack entries entirely, or `[0]` is `undefined`. This is the RED state proving the bug the spec describes.

- [ ] **Step 5: Add `toFeatureItem`'s relaxed-drop parameter and rating/phone/cid extraction**

In `server/workers/lib/serp/dataforseo.ts`, replace `toFeatureItem` (lines 96-113):

```ts
/**
 * One nested entry (or the block itself, for knowledge_graph and local_pack)
 * → a SerpFeatureItem, or null when it carries nothing to attribute.
 *
 * By default an entry needs a url or domain to be worth keeping. local_pack
 * passes `requireUrlOrDomain: false`: DataForSEO frequently returns a local
 * business with neither (no captured website, just a Google Business
 * Profile) — those are often the smallest, most locally-relevant
 * competitors, and dropping them defeats the point of showing local_pack at
 * all. A title or Google's own client id (`cid`) is enough identity to show
 * something.
 */
function toFeatureItem(
  type: SerpFeatureFlag,
  rank: number | null,
  entry: Record<string, unknown>,
  blockRankAbsolute: number | null,
  requireUrlOrDomain: boolean = true,
): SerpFeatureItem | null {
  const url = asString(entry.url) || asString(entry.website) || null;
  const domain = asString(entry.domain) || null;
  const title = asString(entry.title) || null;
  const cid = asString(entry.cid) || null;

  if (requireUrlOrDomain) {
    if (!url && !domain) return null;
  } else if (!title && !cid) {
    return null;
  }

  const ratingValue = isRecord(entry.rating)
    ? asNumberOrNull(entry.rating.value)
    : null;
  const ratingVotes = isRecord(entry.rating)
    ? asNumberOrNull(entry.rating.votes_count)
    : null;

  return {
    type,
    rank,
    domain,
    url,
    title,
    blockRankAbsolute,
    // Both-or-nothing: a rating without a vote count (or vice versa) isn't
    // a usable signal, so it collapses to null rather than a half-filled
    // object the UI would have to guard against separately.
    rating:
      ratingValue !== null && ratingVotes !== null
        ? { value: ratingValue, votesCount: ratingVotes }
        : null,
    phone: asString(entry.phone) || null,
    cid,
  };
}
```

- [ ] **Step 6: Add the local_pack branch to `parseFeatureItems`, remove it from the fallback**

In `server/workers/lib/serp/dataforseo.ts`, in `parseFeatureItems` (currently lines 127-178):

Add a new branch after the `ai_overview` branch (after line 166) and before the generic fallback:

```ts
  // local_pack: each business is its own flat item with type "local_pack"
  // and its own rank_group — there is no wrapper block to look inside, so
  // rawItem IS the business, same as knowledge_graph above but with a real
  // per-item rank instead of a hardcoded 1.
  if (type === "local_pack") {
    const rank = asNumberOrNull(rawItem.rank_group);
    const item = toFeatureItem(type, rank, rawItem, blockRankAbsolute, false);
    return item ? [item] : [];
  }
```

Then update the comment on the generic fallback (currently line 168-169) to drop local_pack from it:

```ts
  // images, video, shopping, top_stories: nested `items` array, no
  // individual rank field — position within the block is the ordinal.
```

- [ ] **Step 7: Run the tests, confirm they pass**

Run: `npx vitest run --project unit server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: PASS, all tests including the three rewritten in Step 3.

- [ ] **Step 8: Add the remaining edge-case tests**

Append to the same `describe` block in `dataforseo.test.ts`, after the test added in Step 3a:

```ts
  it("keeps a local_pack business with no captured website, using title and cid as identity", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  title: "Foto Manufaktur Jena",
                  cid: "2754844324650035941",
                  phone: "+49 3641 000000",
                  rating: { value: 4.9, votes_count: 201 },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([
      {
        type: "local_pack",
        rank: 1,
        domain: null,
        url: null,
        title: "Foto Manufaktur Jena",
        blockRankAbsolute: null,
        rating: { value: 4.9, votesCount: 201 },
        phone: "+49 3641 000000",
        cid: "2754844324650035941",
      },
    ]);
  });

  it("drops a local_pack entry with no title, cid, url, or domain — nothing to identify it by", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                { type: "local_pack", rank_group: 1, phone: "+49 3641 000000" },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems).toEqual([]);
  });

  it("collapses a half-filled rating (value without vote count) to null", () => {
    const result = parseSerpPayload({
      tasks: [
        {
          id: "t",
          tag: "run:1",
          result: [
            {
              items: [
                {
                  type: "local_pack",
                  rank_group: 1,
                  title: "Pizza Place",
                  domain: "pizzaplace.de",
                  url: "https://pizzaplace.de",
                  rating: { value: 4.5 },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result.featureItems[0]!.rating).toBeNull();
  });
```

- [ ] **Step 9: Run the full test file, confirm all pass**

Run: `npx vitest run --project unit server/workers/lib/serp/__tests__/dataforseo.test.ts`
Expected: PASS, all tests.

- [ ] **Step 10: Typecheck and full unit suite**

Run: `npm run typecheck && npm run test:unit`
Expected: no new errors, full suite green.

- [ ] **Step 11: Lint and commit**

```bash
npm run lint
git add shared/types/serp-rankings.ts server/workers/lib/serp/dataforseo.ts server/workers/lib/serp/__tests__/dataforseo.test.ts
git commit -m "fix(serp): parse local_pack businesses as flat items, not a nested block

parseFeatureItems assumed local_pack businesses nest inside a wrapper item's
items[] array, the shape images/video/shopping/top_stories actually use.
Verified against DataForSEO's official docs, their own blog post on
extracting local pack listings, and web search: each business in the 3-pack
is its own flat item with type \"local_pack\" and its own rank_group, directly
in the parent items[] array. The existing test used the wrong nested shape
and passed anyway, giving false coverage.

toFeatureItem also dropped any entry without a url or domain, silently
discarding local businesses that only have a Google Business Profile — often
the smallest, most locally-relevant competitors. local_pack now keeps an
entry with just a title or cid.

Also captures rating/phone/cid, which DataForSEO provides for local_pack
only."
```

---

### Task 2: UI — render the rating next to a local_pack business

**Files:**
- Modify: `app/components/app/SerpFeatureBlock.vue:57-72`
- Modify: `app/components/app/SerpFeatureBlock.test.ts`

**Interfaces:**
- Consumes: `SerpFeatureItem.rating` from Task 1.
- Produces: nothing further tasks depend on — this is the last task in the plan.

- [ ] **Step 1: Write the failing test**

Append to the `describe("SerpFeatureBlock", ...)` block in `app/components/app/SerpFeatureBlock.test.ts`:

```ts
  it("shows the rating next to a listing's title when the item carries one", () => {
    expect(source).toContain("item.rating");
    expect(source).toContain("item.rating.value");
    expect(source).toContain("item.rating.votesCount");
  });
```

- [ ] **Step 2: Run the test, confirm it fails**

Run: `npx vitest run --project unit app/components/app/SerpFeatureBlock.test.ts`
Expected: FAIL — `item.rating` does not appear in the current source.

- [ ] **Step 3: Add the rating span to the template**

In `app/components/app/SerpFeatureBlock.vue`, the `<ul v-else>` block (currently lines 57-72) becomes:

```html
    <ul v-else class="space-y-0.5">
      <li
        v-for="(item, index) in props.items"
        :key="index"
        class="truncate text-xs"
      >
        <span class="font-medium text-foreground">{{
          item.title || item.domain
        }}</span>
        <span
          v-if="item.title && item.domain"
          class="ml-1 text-muted-foreground"
          >{{ item.domain }}</span
        >
        <span v-if="item.rating" class="ml-1 text-muted-foreground">
          ★ {{ item.rating.value.toFixed(1) }} ({{ item.rating.votesCount }})
        </span>
      </li>
    </ul>
```

Only the new `<span v-if="item.rating">` block is added; the two existing spans are unchanged.

- [ ] **Step 4: Run the test, confirm it passes**

Run: `npx vitest run --project unit app/components/app/SerpFeatureBlock.test.ts`
Expected: PASS, all tests in the file.

- [ ] **Step 5: Full unit suite and typecheck**

Run: `npm run typecheck && npm run test:unit`
Expected: no new errors, full suite green.

- [ ] **Step 6: Lint and commit**

```bash
npm run lint
git add app/components/app/SerpFeatureBlock.vue app/components/app/SerpFeatureBlock.test.ts
git commit -m "feat(serp): show a local_pack business's rating in the feature block

toFeatureItem now captures rating/phone/cid for local_pack entries. Renders
the rating (★ 4.8 (112)) next to the title, same muted-foreground style as
the domain segment beside it — absent when DataForSEO didn't return one, no
placeholder gap."
```

---

## Manuelle Abnahme

Kein Browser-Lauf in diesem Plan enthalten. Vor dem Live-Einsatz empfohlen: eine echte SERP-Messung
mit local_pack abwarten (oder per `scripts/serp-reprocess-raw.ts` einen vorhandenen Raw-Payload
neu parsen, falls einer mit local_pack vorliegt) und die Detailseite ansehen — lokale Firmenzeile
erscheint zwischen den organischen Treffern, `—` statt Rangnummer, Sternebewertung wo vorhanden.

## Selbstprüfung des Plans

**Spec-Abdeckung.** Datenvertrag (drei neue Felder) → Task 1 Step 2. Parser-Änderungen (lockere
Drop-Regel, lokaler Zweig, Fallback-Kommentar) → Task 1 Steps 5-6. UI → Task 2. Tests (drei
korrigierte Fixtures, drei neue Randfälle) → Task 1 Steps 3 und 8. Reihenfolge aus der Spec
(Typ → toFeatureItem → Fixture-Korrektur → lokaler Zweig → neue Fälle → UI) exakt übernommen,
mit der Anpassung, dass die Fixture-Korrektur (Spec-Schritt 3) hier vor die Parser-Änderung
(Spec-Schritte 2/4) gezogen ist, um einen echten RED-Zustand zu erzeugen, statt eine bereits
grüne Testdatei zu überschreiben.

**Platzhalter.** Keine — jeder Schritt enthält den vollständigen Code.

**Typkonsistenz.** `SerpFeatureItem.rating`/`phone`/`cid` (Task 1 Step 2) fließen unverändert in
jeden `toEqual`-Testfall (Task 1 Step 3, 8) und in `SerpFeatureBlock.vue`s Template (Task 2 Step 3)
— gleiche Feldnamen, gleiche Struktur (`{ value, votesCount }`), durchgehend.
