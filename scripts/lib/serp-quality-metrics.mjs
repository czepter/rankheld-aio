// Pure functions for scripts/serp-quality-report.mjs. No imports, no I/O: the
// report must be testable without a database, and nothing here may be able to
// reach one.
//
// Position / goto / domain logic is duplicated from the server code on purpose
// (a plain .mjs cannot resolve the server import aliases). The unit test pins
// every copy to the original: projectDomain, ownItemForDomain and isGotoUrl.

// ---------------------------------------------------------------------------
// Constants. Fixed BEFORE the first run on real data; changing one has to be
// stated in the report that uses it.
// ---------------------------------------------------------------------------

export const ERAS = {
  // serp_measurements exists from here (commit 4719c48); earlier rows are
  // `unknown_legacy`, read as such.
  diagnosticsFrom: "2026-10-07",
  // miss-recheck.ts (bb5fcdb): an `ok` crawl that lost a tracked rank is
  // measured once more and the second answer overwrites the day.
  recheckFrom: "2026-10-15",
  // 45be240: goto links are resolved before import.
  gotoFixFrom: "2026-11-02",
};

export const THRESHOLDS = {
  // 400 events-free samples put the Wilson upper bound just under 1 %.
  minSamples: 400,
  buildLowerBound: 0.005,
  noBuildUpperBound: 0.01,
  uThreshold: 0.01,
  signTestAlpha: 0.05,
  // Observation mark only, without consequence.
  observationRate: 0.03,
  minTriplesPerKeyword: 7,
  // Zacke: jump of at least this many places, return within `returnTolerance`.
  jump: 3,
  returnTolerance: 1,
  // SERP anomaly (M6)
  minComparisonDomains: 5,
  comparisonSpread: 1,
  anomalyShare: 0.3,
  anomalyJump: 3,
  // Own position below this is too deep for a gap to prove a jump >= 3.
  depthMargin: 2,
  // A legacy row carries no depth; the application default applies.
  assumedDepth: 20,
  // M3: only SERPs asked deeper than page 1 can lack page 2.
  pageSize: 10,
  maxWindowWeeks: 8,
  sampleZacken: 20,
  sampleAnomalies: 10,
  topDays: 5,
  topKeywords: 10,
  minDayN: 5,
};

export const DEFAULT_DECISION_FROM = "2026-10-19";

export const Z95 = 1.959963984540054;

// ---------------------------------------------------------------------------
// Dates (UTC, 'YYYY-MM-DD' strings throughout)
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

function toMs(date) {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isValidDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    fromMs(toMs(value)) === value
  );
}

export function addDays(date, days) {
  return fromMs(toMs(date) + days * DAY_MS);
}

/** ISO week of a UTC day, e.g. "2026-W44". Sorts lexicographically. */
export function isoWeek(date) {
  const ms = toMs(date);
  const dayIndex = (new Date(ms).getUTCDay() + 6) % 7; // Monday = 0
  const thursday = ms - dayIndex * DAY_MS + 3 * DAY_MS;
  const isoYear = new Date(thursday).getUTCFullYear();
  const jan4 = Date.UTC(isoYear, 0, 4);
  const jan4Index = (new Date(jan4).getUTCDay() + 6) % 7;
  const firstThursday = jan4 - jan4Index * DAY_MS + 3 * DAY_MS;
  const week = 1 + Math.round((thursday - firstThursday) / (7 * DAY_MS));
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

/** Monday and Sunday of an ISO week string. */
export function weekBounds(week) {
  const [yearPart, weekPart] = week.split("-W");
  const year = Number(yearPart);
  const jan4 = Date.UTC(year, 0, 4);
  const jan4Index = (new Date(jan4).getUTCDay() + 6) % 7;
  const monday =
    jan4 - jan4Index * DAY_MS + (Number(weekPart) - 1) * 7 * DAY_MS;
  return { start: fromMs(monday), end: fromMs(monday + 6 * DAY_MS) };
}

export function eraOf(date) {
  if (date >= ERAS.gotoFixFrom) return "gotofix";
  if (date >= ERAS.recheckFrom) return "recheck";
  if (date >= ERAS.diagnosticsFrom) return "diagnostics";
  return "legacy";
}

const ERA_LABEL = {
  legacy: "Altzeit",
  diagnostics: "Messdiagnose",
  recheck: "ab Recheck 15.10.",
  gotofix: "ab goto-Fix 02.11.",
};

/** Era of a week; "A → B" when the week contains a change. */
export function eraLabel(week) {
  const { start, end } = weekBounds(week);
  const first = ERA_LABEL[eraOf(start)];
  const last = ERA_LABEL[eraOf(end)];
  return first === last ? first : `${first} → ${last}`;
}

// ---------------------------------------------------------------------------
// Copies of server logic (parity-tested)
// ---------------------------------------------------------------------------

/** server/services/serp/constants.ts projectDomain */
export function projectDomain(rootUrl) {
  try {
    return new URL(rootUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return rootUrl
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .toLowerCase();
  }
}

// server/workers/lib/serp/dataforseo.ts GOTO_URL_RE
const GOTO_URL_RE =
  /^(?:https?:\/\/(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?)?\/goto\?url=/i;

export function isGotoUrl(value) {
  return GOTO_URL_RE.test(value);
}

function normalizeHost(domain) {
  return domain.replace(/^www\./, "").toLowerCase();
}

/**
 * Stored `items` JSONB -> the little the report needs. Items without a numeric
 * rank or a string domain cannot be placed and are skipped.
 */
export function condenseItems(rawItems) {
  const items = [];
  let maxRank = null;
  let hasGoto = false;
  if (Array.isArray(rawItems)) {
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const url = typeof raw.url === "string" ? raw.url : "";
      if (url && isGotoUrl(url)) hasGoto = true;
      if (typeof raw.rank !== "number" || typeof raw.domain !== "string") {
        continue;
      }
      items.push({ host: normalizeHost(raw.domain), rank: raw.rank, url });
      if (maxRank === null || raw.rank > maxRank) maxRank = raw.rank;
    }
  }
  return { items, maxRank, hasGoto };
}

/**
 * Best (lowest-rank) item of a domain or its subdomains; the first one wins on
 * a tie. Mirrors ownItemForDomain in dataforseo.ts.
 */
export function ownItem(items, domain) {
  const needle = normalizeHost(domain);
  let best = null;
  for (const item of items) {
    if (item.host === needle || item.host.endsWith(`.${needle}`)) {
      if (best === null || item.rank < best.rank) best = item;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

/** 95 % Wilson interval of k events in n samples. */
export function wilson(k, n, z = Z95) {
  if (!(n > 0)) return { rate: null, low: null, high: null };
  const p = k / n;
  const z2 = z * z;
  const denominator = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denominator;
  const half =
    (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominator;
  return {
    rate: p,
    low: Math.max(0, centre - half),
    high: Math.min(1, centre + half),
  };
}

/** One-sided sign test: P(X >= k) for X ~ Binomial(k + other, 1/2). */
export function signTestP(k, other) {
  const n = k + other;
  if (n === 0 || k <= 0) return 1;
  const logFactorial = [0];
  for (let i = 1; i <= n; i += 1) {
    logFactorial.push(logFactorial[i - 1] + Math.log(i));
  }
  let p = 0;
  for (let i = k; i <= n; i += 1) {
    p += Math.exp(
      logFactorial[n] - logFactorial[i] - logFactorial[n - i] - n * Math.LN2,
    );
  }
  return Math.min(1, p);
}

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Deterministic spread over events: ordered by a hash of unit and date. */
export function sampleEvents(events, count) {
  return [...events]
    .map((event) => ({
      event,
      hash: fnv1a(`${event.serpKeywordId}|${event.date}|${event.kind}`),
    }))
    .sort((a, b) => a.hash - b.hash || (a.event.date < b.event.date ? -1 : 1))
    .slice(0, count)
    .map((entry) => entry.event)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.serpKeywordId - b.serpKeywordId,
    );
}

// ---------------------------------------------------------------------------
// Safety: the role check that runs before the first data query
// ---------------------------------------------------------------------------

export const EXPECTED_ROLE = "rankheld_agent_ro";
export const WRITE_PRIVILEGES = "INSERT, UPDATE, DELETE, TRUNCATE";

/** `row` = { role, canWrite } from the start-up query. */
export function evaluateRoleCheck(row) {
  if (!row || row.role !== EXPECTED_ROLE) {
    return {
      ok: false,
      reason: `Verbindung läuft als "${row?.role ?? "?"}", erwartet ist "${EXPECTED_ROLE}".`,
    };
  }
  if (row.canWrite !== false) {
    return {
      ok: false,
      reason: `Die Rolle ${EXPECTED_ROLE} hat Schreibrechte auf mindestens eine gelesene Tabelle.`,
    };
  }
  return { ok: true, reason: null };
}

// ---------------------------------------------------------------------------
// M1, M2, M4: unit-day counters
// ---------------------------------------------------------------------------

const STATUSES = ["ok", "partial", "failed", "empty", "unknown_legacy"];

/**
 * Accumulates unit-day rows { date, status, depthRequested, depthFetched,
 * retryCount, providerTaskId } by ISO week.
 */
export function createUnitDayCounter() {
  const weeks = new Map();
  const slot = (week) => {
    let entry = weeks.get(week);
    if (!entry) {
      entry = {
        total: 0,
        status: Object.fromEntries(STATUSES.map((s) => [s, 0])),
        failedWithoutRun: 0,
        measured: 0,
        short: 0,
        inconsistent: 0,
        retries: {},
      };
      weeks.set(week, entry);
    }
    return entry;
  };
  return {
    add(row) {
      const entry = slot(isoWeek(row.date));
      const status = STATUSES.includes(row.status)
        ? row.status
        : "unknown_legacy";
      entry.total += 1;
      entry.status[status] += 1;
      if (status === "failed" && row.providerTaskId == null) {
        entry.failedWithoutRun += 1;
      }
      if (status === "unknown_legacy") return;
      // M2: depth_fetched < depth_requested must be the same as "not ok".
      entry.measured += 1;
      const short = (row.depthFetched ?? 0) < (row.depthRequested ?? 0);
      if (short) entry.short += 1;
      if (short !== (status !== "ok")) entry.inconsistent += 1;
      // M4
      const bucket = Math.min(row.retryCount ?? 0, 3);
      entry.retries[status] ??= [0, 0, 0, 0];
      entry.retries[status][bucket] += 1;
    },
    result() {
      return [...weeks.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week, entry]) => ({ week, era: eraLabel(week), ...entry }));
    },
  };
}

// ---------------------------------------------------------------------------
// M3, M5, M6: per unit
// ---------------------------------------------------------------------------

/**
 * Builds the day record analyzeUnit works on from a Q3 row.
 * row: { date, status, depthRequested, depthFetched, retryCount,
 *        measurementTaskId, rankingTaskId, items, hasRanking }
 */
export function toDay(row) {
  const condensed = condenseItems(row.items);
  const taskMismatch =
    row.measurementTaskId != null &&
    row.rankingTaskId != null &&
    row.measurementTaskId !== row.rankingTaskId;
  return {
    date: row.date,
    status: row.status ?? "unknown_legacy",
    depthRequested: row.depthRequested ?? null,
    hasRanking: Boolean(row.hasRanking),
    items: condensed.items,
    maxRank: condensed.maxRank,
    hasGoto: condensed.hasGoto,
    taskMismatch,
  };
}

const USABLE = new Set(["ok", "unknown_legacy"]);

function bestRankByHost(items) {
  const map = new Map();
  for (const item of items) {
    const known = map.get(item.host);
    if (known === undefined || item.rank < known) map.set(item.host, item.rank);
  }
  return map;
}

/** M6 for one tripel; null while fewer than 5 comparison domains exist. */
function serpAnomaly(prev, day, next) {
  const depth = day.depthRequested ?? THRESHOLDS.assumedDepth;
  const limit = depth - THRESHOLDS.depthMargin;
  const before = bestRankByHost(prev.items);
  const middle = bestRankByHost(day.items);
  const after = bestRankByHost(next.items);
  let size = 0;
  let deviating = 0;
  for (const [host, a] of before) {
    const c = after.get(host);
    if (c === undefined) continue;
    if (Math.abs(c - a) > THRESHOLDS.comparisonSpread) continue;
    if (Math.max(a, c) > limit) continue;
    size += 1;
    const b = middle.get(host);
    if (b === undefined || Math.abs(b - a) >= THRESHOLDS.anomalyJump) {
      deviating += 1;
    }
  }
  if (size < THRESHOLDS.minComparisonDomains) return null;
  return {
    size,
    deviating,
    anomalous: deviating / size >= THRESHOLDS.anomalyShare,
  };
}

/** One own domain on one tripel. */
function classifyDomain(entry, days, allOk, belowRecheck, depth) {
  const { prev, day, next, before } = days;
  const a = ownItem(prev.items, entry.domain);
  const b = ownItem(day.items, entry.domain);
  const c = ownItem(next.items, entry.domain);
  const out = {
    domain: entry.domain,
    projectCuids: entry.projectCuids,
    a: a?.rank ?? null,
    b: b?.rank ?? null,
    c: c?.rank ?? null,
    evaluable: a !== null && c !== null,
    kind: null,
    stable: false,
    urlChanged: false,
  };
  if (!out.evaluable) return out;
  if (Math.abs(c.rank - a.rank) > THRESHOLDS.returnTolerance) return out;
  if (b !== null) {
    if (Math.abs(b.rank - a.rank) >= THRESHOLDS.jump) {
      out.kind = b.rank > a.rank ? "zacke_down" : "zacke_up";
      out.urlChanged = b.url !== a.url;
      const d2 = before ? ownItem(before.items, entry.domain) : null;
      out.stable =
        d2 !== null && Math.abs(d2.rank - a.rank) <= THRESHOLDS.returnTolerance;
    }
  } else if (
    allOk &&
    belowRecheck &&
    a.rank <= depth - THRESHOLDS.depthMargin
  ) {
    // Only before the miss recheck: afterwards the recheck overwrites exactly
    // this case, so a gap is no longer evidence of a measurement artefact.
    out.kind = "ausfall";
  }
  return out;
}

/**
 * Analyses one unit.
 *   days:    day records (see toDay), any order
 *   domains: [{ domain, projectCuids }]
 *   period:  { from, to } or null bounds, applied to the middle day D
 * Returns { tripel: [...], m3: [...] }.
 *
 * Exclusions, each tripel counted once, in this order: gap (no calendar
 * neighbour on a side), status (a day is not ok / unknown_legacy or has no
 * stored SERP), goto, task_mismatch (ranking and measurement come from
 * different tasks), too_few (the unit has fewer than 7 evaluable tripel).
 */
export function analyzeUnit({
  serpKeywordId,
  keyword,
  days,
  domains,
  period = {},
}) {
  const sorted = [...days].sort((x, y) => x.date.localeCompare(y.date));
  const byDate = new Map(sorted.map((day) => [day.date, day]));
  const tripel = [];
  const m3 = [];

  for (const day of sorted) {
    if (period.from && day.date < period.from) continue;
    if (period.to && day.date > period.to) continue;

    if (
      day.status === "ok" &&
      day.hasRanking &&
      (day.depthRequested ?? 0) > THRESHOLDS.pageSize
    ) {
      m3.push({
        date: day.date,
        maxRank: day.maxRank,
        noPageTwo: day.maxRank !== null && day.maxRank <= THRESHOLDS.pageSize,
      });
    }

    if (!day.hasRanking) continue;
    const record = {
      serpKeywordId,
      keyword,
      date: day.date,
      week: isoWeek(day.date),
      excluded: null,
      allOk: false,
      m6: null,
      domains: [],
    };
    tripel.push(record);

    const prev = byDate.get(addDays(day.date, -1));
    const next = byDate.get(addDays(day.date, 1));
    if (!prev || !next) {
      record.excluded = "gap";
      continue;
    }
    const trio = [prev, day, next];
    if (!trio.every((d) => d.hasRanking && USABLE.has(d.status))) {
      record.excluded = "status";
      continue;
    }
    if (trio.some((d) => d.hasGoto)) {
      record.excluded = "goto";
      continue;
    }
    if (trio.some((d) => d.taskMismatch)) {
      record.excluded = "task_mismatch";
      continue;
    }

    record.allOk = trio.every((d) => d.status === "ok");
    const depth = day.depthRequested ?? THRESHOLDS.assumedDepth;
    const before = byDate.get(addDays(day.date, -2));
    const beforeUsable =
      before && before.hasRanking && USABLE.has(before.status) ? before : null;
    record.m6 = serpAnomaly(prev, day, next);
    record.domains = domains.map((entry) =>
      classifyDomain(
        entry,
        { prev, day, next, before: beforeUsable },
        record.allOk,
        day.date < ERAS.recheckFrom,
        depth,
      ),
    );
  }

  const evaluable = tripel.filter((r) => r.excluded === null);
  if (evaluable.length < THRESHOLDS.minTriplesPerKeyword) {
    for (const record of evaluable) {
      record.excluded = "too_few";
      record.m6 = null;
      record.domains = [];
    }
  }
  return { tripel, m3 };
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

export const EXCLUSION_ORDER = [
  "gap",
  "status",
  "goto",
  "task_mismatch",
  "too_few",
];

function emptyWeek(week) {
  return {
    week,
    era: eraLabel(week),
    tripel: 0,
    m6Days: 0,
    anomalies: 0,
    n: 0,
    down: 0,
    up: 0,
    stable: 0,
    urlChanged: 0,
    ausfallN: 0,
    ausfall: 0,
  };
}

function addRecord(target, record) {
  target.tripel += 1;
  if (record.m6) {
    target.m6Days += 1;
    if (record.m6.anomalous) target.anomalies += 1;
  }
  for (const d of record.domains) {
    if (!d.evaluable) continue;
    target.n += 1;
    if (d.kind === "zacke_down") target.down += 1;
    if (d.kind === "zacke_up") target.up += 1;
    if (d.kind === "zacke_down" || d.kind === "zacke_up") {
      if (d.stable) target.stable += 1;
      if (d.urlChanged) target.urlChanged += 1;
    }
    if (record.allOk && record.date < ERAS.recheckFrom) {
      target.ausfallN += 1;
      if (d.kind === "ausfall") target.ausfall += 1;
    }
  }
}

/** Complete ISO weeks from `decisionFrom` through `asOf`, newest 8 at most. */
export function decisionWeeks(decisionFrom, asOf) {
  const weeks = [];
  let cursor = weekBounds(isoWeek(decisionFrom)).start;
  if (cursor < decisionFrom) cursor = addDays(cursor, 7);
  while (addDays(cursor, 6) <= asOf) {
    weeks.push(isoWeek(cursor));
    cursor = addDays(cursor, 7);
  }
  return weeks.slice(-THRESHOLDS.maxWindowWeeks);
}

/**
 * The decision. Triggers are S (SERP anomalies) and U (surplus of downward
 * over upward jumps); the failure jump A is NOT an input: since 15.10. the miss
 * recheck catches that case itself and overwrites it, so A would be circular.
 * U is a lower bound: upward jumps are not a pure control (missing results
 * above the domain lift it too).
 *
 * input: { unitDays, anomalies, n, down, up }
 */
export function decide(input) {
  const { unitDays, anomalies, n, down, up } = input;
  const s = wilson(anomalies, unitDays);
  const u = n > 0 ? (down - up) / n : null;
  const p = signTestP(down, up);
  const base = { s, u, p, unitDays, n, anomalies, down, up };

  if (unitDays < THRESHOLDS.minSamples || n < THRESHOLDS.minSamples) {
    return { ...base, result: "undecidable", trigger: null };
  }
  if (s.low >= THRESHOLDS.buildLowerBound) {
    return { ...base, result: "build", trigger: "S" };
  }
  if (u >= THRESHOLDS.uThreshold && p < THRESHOLDS.signTestAlpha) {
    return { ...base, result: "build", trigger: "U" };
  }
  if (s.high < THRESHOLDS.noBuildUpperBound && u < THRESHOLDS.uThreshold) {
    return { ...base, result: "no_build", trigger: null };
  }
  return { ...base, result: "observe", trigger: null };
}

function eventFor(record, d) {
  return {
    kind: d.kind,
    serpKeywordId: record.serpKeywordId,
    keyword: record.keyword,
    date: record.date,
    from: addDays(record.date, -2),
    to: addDays(record.date, 2),
    projectCuids: d.projectCuids,
    domain: d.domain,
    positions: [d.a, d.b, d.c],
  };
}

/**
 * Everything the report prints, from the unit analyses.
 *   units:   [{ tripel, m3 }]
 *   options: { decisionFrom, asOf }
 */
export function buildReport({ units, unitDayWeeks, options }) {
  const weeks = new Map();
  const exclusions = Object.fromEntries(EXCLUSION_ORDER.map((r) => [r, 0]));
  let candidates = 0;
  let m6TooSmall = 0;
  const m3Weeks = new Map();
  const m3Distribution = {
    "<=5": 0,
    "6-10": 0,
    "11-15": 0,
    "16-20": 0,
    ">20": 0,
  };
  let m3NoItems = 0;
  const dayStats = new Map();
  const keywordStats = new Map();
  const zackenEvents = [];
  const anomalyEvents = [];

  const window = decisionWeeks(options.decisionFrom, options.asOf);
  const windowSet = new Set(window);
  const decisionSums = { unitDays: 0, anomalies: 0, n: 0, down: 0, up: 0 };

  for (const unit of units) {
    for (const entry of unit.m3) {
      const week = isoWeek(entry.date);
      const slot = m3Weeks.get(week) ?? { total: 0, noPageTwo: 0 };
      slot.total += 1;
      if (entry.noPageTwo) slot.noPageTwo += 1;
      m3Weeks.set(week, slot);
      if (entry.maxRank === null) m3NoItems += 1;
      else if (entry.maxRank <= 5) m3Distribution["<=5"] += 1;
      else if (entry.maxRank <= 10) m3Distribution["6-10"] += 1;
      else if (entry.maxRank <= 15) m3Distribution["11-15"] += 1;
      else if (entry.maxRank <= 20) m3Distribution["16-20"] += 1;
      else m3Distribution[">20"] += 1;
    }

    for (const record of unit.tripel) {
      candidates += 1;
      if (record.excluded) {
        exclusions[record.excluded] += 1;
        continue;
      }
      if (!record.m6) m6TooSmall += 1;
      const row = weeks.get(record.week) ?? emptyWeek(record.week);
      weeks.set(record.week, row);
      addRecord(row, record);

      const day = dayStats.get(record.date) ?? { n: 0, zacken: 0 };
      const kw = keywordStats.get(record.serpKeywordId) ?? {
        keyword: record.keyword,
        zacken: 0,
      };
      for (const d of record.domains) {
        if (d.evaluable) day.n += 1;
        if (d.kind === "zacke_down" || d.kind === "zacke_up") {
          day.zacken += 1;
          kw.zacken += 1;
        }
        if (d.kind) zackenEvents.push(eventFor(record, d));
      }
      dayStats.set(record.date, day);
      keywordStats.set(record.serpKeywordId, kw);
      if (record.m6?.anomalous) {
        anomalyEvents.push({
          kind: "anomalie",
          serpKeywordId: record.serpKeywordId,
          keyword: record.keyword,
          date: record.date,
          from: addDays(record.date, -2),
          to: addDays(record.date, 2),
          projectCuids: [],
          domain: null,
          positions: [record.m6.deviating, record.m6.size],
        });
      }

      if (record.allOk && windowSet.has(record.week)) {
        const inWindow = emptyWeek(record.week);
        addRecord(inWindow, record);
        decisionSums.unitDays += inWindow.m6Days;
        decisionSums.anomalies += inWindow.anomalies;
        decisionSums.n += inWindow.n;
        decisionSums.down += inWindow.down;
        decisionSums.up += inWindow.up;
      }
    }
  }

  const weekly = [...weeks.values()].sort((a, b) =>
    a.week.localeCompare(b.week),
  );
  const zackenTotal = weekly.reduce((sum, w) => sum + w.down + w.up, 0);
  const nTotal = weekly.reduce((sum, w) => sum + w.n, 0);

  const topDays = [...dayStats.entries()]
    .filter(([, v]) => v.n >= THRESHOLDS.minDayN)
    .map(([date, v]) => ({
      date,
      n: v.n,
      zacken: v.zacken,
      share: v.zacken / v.n,
    }))
    .sort((a, b) => b.share - a.share || a.date.localeCompare(b.date))
    .slice(0, THRESHOLDS.topDays);
  const topKeywordList = [...keywordStats.entries()]
    .map(([id, v]) => ({
      serpKeywordId: id,
      keyword: v.keyword,
      zacken: v.zacken,
    }))
    .sort((a, b) => b.zacken - a.zacken || a.serpKeywordId - b.serpKeywordId)
    .slice(0, THRESHOLDS.topKeywords);
  const topKeywordShare =
    zackenTotal > 0
      ? topKeywordList.reduce((sum, k) => sum + k.zacken, 0) / zackenTotal
      : null;

  const sumWeeks = (key) => weekly.reduce((sum, w) => sum + w[key], 0);

  return {
    unitDayWeeks,
    weekly,
    m3: {
      weeks: [...m3Weeks.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week, v]) => ({ week, era: eraLabel(week), ...v })),
      distribution: m3Distribution,
      noItems: m3NoItems,
    },
    exclusions: { candidates, m6TooSmall, ...exclusions },
    controls: {
      zackenTotal,
      nTotal,
      observationRate: nTotal > 0 ? zackenTotal / nTotal : null,
      observationRateAboveMark:
        nTotal > 0 && zackenTotal / nTotal > THRESHOLDS.observationRate,
      stableShare: zackenTotal > 0 ? sumWeeks("stable") / zackenTotal : null,
      urlChangedShare:
        zackenTotal > 0 ? sumWeeks("urlChanged") / zackenTotal : null,
      topDays,
      topKeywords: topKeywordList,
      topKeywordShare,
    },
    ausfall: {
      note: "nur beschreibend, nur vor dem Miss-Recheck, kein Auslöser",
      before: ERAS.recheckFrom,
      n: sumWeeks("ausfallN"),
      count: sumWeeks("ausfall"),
    },
    decision: {
      window,
      decisionFrom: options.decisionFrom,
      asOf: options.asOf,
      ...decide(decisionSums),
    },
    samples: {
      zacken: sampleEvents(zackenEvents, THRESHOLDS.sampleZacken),
      anomalies: sampleEvents(anomalyEvents, THRESHOLDS.sampleAnomalies),
    },
  };
}
