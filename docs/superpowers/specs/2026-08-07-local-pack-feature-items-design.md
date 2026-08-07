# Local Pack Feature Items — Design

**Datum:** 2026-08-07
**Betrifft:** `server/workers/lib/serp/dataforseo.ts`, `shared/types/serp-rankings.ts`,
`app/components/app/SerpFeatureBlock.vue`
**Status:** entworfen, abgenommen im Brainstorming

## Problem

Die SERP-Detailseite zeigt für local_pack nur das Vorhanden-Flag ("local_pack vorhanden"),
nie die eigentlichen Einträge — anders als bei `people_also_ask`, `images` etc., wo die
Listing-Titel unter dem Feature-Badge erscheinen.

Ursache: `parseFeatureItems` (`server/workers/lib/serp/dataforseo.ts:127-178`) behandelt
local_pack im generischen Fallback-Zweig (Zeile 168-177), der annimmt, die Betriebe stecken
verschachtelt in `rawItem.items[]` — dieselbe Form wie `images`/`video`/`shopping`/
`top_stories`. Gegen drei unabhängige DataForSEO-Quellen geprüft (offizielle Doku via
WebFetch, DataForSEO-Blogpost zu Local-Pack-Extraktion, Web-Suche): local_pack liefert
stattdessen **jeden Betrieb als eigenes flaches Item** mit `type: "local_pack"` und einem
eigenen `rank_group` (1, 2, 3, ...), direkt in `row.items[]` — kein Wrapper. Der Fallback-Zweig
prüft `if (!Array.isArray(rawItem.items)) return [];`; bei einem flachen Betriebs-Item existiert
`rawItem.items` nicht, also liefert der Aufruf für jeden local_pack-Eintrag `[]`. Das Flag
`features.add("local_pack")` (Zeile 293-294) wird trotzdem korrekt gesetzt — das läuft über den
`type`-Vergleich, unabhängig von der Verschachtelungsannahme — deshalb sieht der Nutzer das
Badge, aber nie die Einträge.

Bestätigt am bestehenden Test (`server/workers/lib/serp/__tests__/dataforseo.test.ts:249-335`):
Das Fixture nutzt die falsche verschachtelte Form und täuscht dadurch grüne Abdeckung vor, die
gegen die reale API-Form nichts beweist.

Zweiter, unabhängiger Verlust: Selbst mit korrektem Parsing verwirft `toFeatureItem`
(`dataforseo.ts:96-113`) jeden Eintrag ohne `url` **und** `domain`. Lokale Betriebe ohne
erfasste Website — laut DataForSEO-Doku ein Normalfall, sie liefern dann nur `title`, `phone`,
`rating`, `cid` — fallen komplett raus. Das sind oft genau die kleinen, unabhängigen
Konkurrenten, die für lokale SEO am relevantesten sind.

## Ziele

- local_pack-Einträge erscheinen im Feature-Block wie jeder andere Feature-Typ.
- Betriebe ohne Website werden nicht verworfen, solange sie irgendein Identifikationsmerkmal
  (Titel oder `cid`) tragen.
- Rating wird erfasst und in der UI als Zusatz zum Titel angezeigt.
- Telefonnummer und `cid` werden erfasst und gespeichert, aber in dieser Runde nicht gerendert —
  kein sinnvoller Platz in der kompakten Listenzeile, später ohne erneutes Parsing nutzbar.

**Nicht-Ziele:** `images`/`video`/`shopping`/`top_stories` werden in dieser Runde nicht gegen
reale DataForSEO-Payloads verifiziert — sie sind nicht Gegenstand der Nutzerfrage, und es gibt
keinen Hinweis auf einen Fehler dort. `buildFeatureOwnership` wird nicht geändert; die
Domain-Ownership-Logik funktioniert für Einträge ohne Domain bereits korrekt (leerer
Vergleichsstring matcht nie eine echte Domain, fällt sauber auf `"present"`).

## Datenvertrag

`SerpFeatureItem` (`shared/types/serp-rankings.ts:53-63`) erhält drei neue optionale Felder:

```ts
export type SerpFeatureItem = {
  type: SerpFeatureFlag;
  rank: number | null;
  domain: string | null;
  url: string | null;
  title: string | null;
  blockRankAbsolute: number | null;
  /** Google rating, only ever populated for local_pack entries — DataForSEO
   * doesn't return this for other feature types. */
  rating: { value: number; votesCount: number } | null;
  /** Only ever populated for local_pack entries. */
  phone: string | null;
  /** Google-defined client id, usable with the Google Reviews API. Only ever
   * populated for local_pack entries. */
  cid: string | null;
};
```

Kein Schema-/Migrations-Bedarf — `serp_rankings.feature_items` ist jsonb, die drei Felder sind
für jeden bestehenden Feature-Typ einfach `null`.

## Parser-Änderungen

`toFeatureItem` bekommt einen fünften, optionalen Parameter, der die Drop-Bedingung lockert:

```ts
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

`rating`/`phone`/`cid` werden unabhängig vom Typ generisch gelesen — für jeden Nicht-local_pack-
Typ liefert DataForSEO diese Felder schlicht nicht, sie bleiben `null`. Kein Sonderfall pro Typ
nötig.

`parseFeatureItems` bekommt einen eigenen `local_pack`-Zweig, analog zum bestehenden
`knowledge_graph`-Zweig — jedes `rawItem` **ist** bereits ein Betrieb, kein Container:

```ts
  if (type === "local_pack") {
    const rank = asNumberOrNull(rawItem.rank_group);
    const item = toFeatureItem(type, rank, rawItem, blockRankAbsolute, false);
    return item ? [item] : [];
  }
```

Eingefügt vor dem bestehenden generischen Fallback-Zweig (Zeile 168-177), `local_pack` aus
dessen Kommentar und aus der gedanklichen Zugehörigkeit zu dieser Gruppe entfernt — der
Fallback bleibt für `images`/`video`/`shopping`/`top_stories` unverändert zuständig.

`rank` kommt aus `rawItem.rank_group` (Position 1/2/3 innerhalb des Local Packs), nicht aus dem
Schleifenindex — jedes local_pack-Item trägt diesen Wert bereits selbst, anders als bei den
Fallback-Typen, wo die Position erst aus der Reihenfolge im verschachtelten Array folgt.

## UI

`SerpFeatureBlock.vue:57-72` — die bestehende `<li>`-Zeile (`item.title || item.domain`, dann
optional `item.domain`) bekommt ein drittes optionales Segment für die Bewertung:

```html
        <span v-if="item.rating" class="ml-1 text-muted-foreground">
          ★ {{ item.rating.value.toFixed(1) }} ({{ item.rating.votesCount }})
        </span>
```

Gleicher `text-muted-foreground`-Stil wie die bestehende Domain-Anzeige daneben, damit sich die
Zeile nicht optisch verschiebt, ob eine Bewertung vorhanden ist oder nicht (lokale Betriebe ohne
Website haben typischerweise auch kein `domain`-Segment, das Rating füllt die Zeile dann
sinnvoll).

`phone`/`cid` werden nicht gerendert — bewusste Auslassung, kein API-Vertrag, der sie ausschließt.

## Tests

`server/workers/lib/serp/__tests__/dataforseo.test.ts:249-335` — das lokale-Pack-Fixture wird
von der falschen verschachtelten Form auf die reale flache Form umgestellt: drei separate
`{ type: "local_pack", rank_group: 1, ... }`-Items direkt in `result[0].items`, statt eines
Wrapper-Items mit `items: [...]`.

Neue Fälle:
- drei Betriebe mit `rank_group` 1/2/3 ergeben drei `SerpFeatureItem`s mit korrektem `rank`,
  in Eingabereihenfolge (nicht nach `rank_group` sortiert — die Reihenfolge, in der DataForSEO
  sie liefert, ist bereits die Rangfolge).
- ein Betrieb mit nur `title` und `cid` (kein `domain`, keine `url`) überlebt und trägt
  `domain: null, url: null`.
- ein Betrieb ganz ohne `title`, `cid`, `domain`, `url` wird verworfen.
- `rating`/`phone`/`cid` landen unverändert im geparsten Item; ein Betrieb ohne `rating`-Objekt
  ergibt `rating: null`, nicht ein Objekt mit `null`-Feldern.
- ein Nicht-local_pack-Typ (z.B. `images`) bekommt weiterhin `rating: null, phone: null,
  cid: null`, auch wenn `toFeatureItem` diese Felder jetzt generisch liest — es gibt in dessen
  Fixture keine solchen Rohfelder.

Kein separater Test für die UI-Änderung nötig über das bestehende Muster hinaus, falls
`SerpFeatureBlock.vue` bereits Rendering-Tests hat — sonst ein Snapshot-/Source-Test analog zu
den bestehenden Mustern in diesem Codebase (`readFileSync` + Assertion), der prüft, dass
`item.rating` bedingt gerendert wird.

## Reihenfolge

1. `SerpFeatureItem` um die drei Felder erweitern (Typänderung zuerst, macht die folgenden
   Schritte typsicher).
2. `toFeatureItem` um den fünften Parameter und die Rating/Phone/cid-Extraktion erweitern.
3. Bestehendes Fixture in `dataforseo.test.ts` auf die reale flache Form korrigieren (muss vor
   dem lokalen `local_pack`-Zweig rot werden, dann grün).
4. `local_pack`-Zweig in `parseFeatureItems` ergänzen, aus dem Fallback-Kommentar entfernen.
5. Neue Testfälle (Betrieb ohne Website, Betrieb ganz ohne Merkmal, Rating-Rundreise).
6. `SerpFeatureBlock.vue` um die Rating-Anzeige ergänzen.
