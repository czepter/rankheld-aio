# ADR-010: Live provider calls through one gateway

## Status

Accepted (2026-12-02, owner decision 3 of RANKH-30)

## Context

- Rank tracking talks to the data provider (DataForSEO) in two steps: it posts
  tasks to a queue and receives the result by postback. This is the cheapest
  mode and it stays.
- Research and on-demand features (keyword research, a "people also ask"
  lookup, backlinks, AI answers) need an answer in the same request, which the
  provider offers as live endpoints at a higher price per request.
- Before this decision there was no common path for such calls. The first live
  call (`rankheld_fetch_paa`) had its own daily counter, no cache and no cost
  record. The only cost figure was an account-wide sum read from an audit log
  that misses abandoned tasks and counts a re-delivered result twice.
- Every paid feature needs the same four things: a cached answer, a cost per
  project, a spend limit and one error vocabulary. Building them per feature
  means building them wrong at least once.

## Decision

### Live calls are allowed, through one gateway only

A live (synchronous) call to a paid provider endpoint may be made only through
`callProvider` (`server/services/provider/gateway.ts`). A feature defines its
call type with `defineProviderCall` in
`server/services/provider/calls/<area>.ts`; nothing else sends a paid request.
Rank tracking and search volume stay on queue and postback.

### What the gateway does, in this order

1. Checks that the provider is configured. A missing login or password is
   `provider_not_configured`; no request is sent. Both queue enqueue paths do
   the same, through the shared transport.
2. Resolves the project through `requireOwnedProject` (a system actor passes
   `asSystem("<reason>")` and may pass `null` for account-level work).
3. Looks up the cache. A hit returns the stored answer with cost 0.
4. Refuses a call whose estimated worst case is above the caller's
   `maxCostUsd` (`cost_above_max`, 422).
5. Reserves the estimate at the spend guard (a port; the Postgres guard of
   RANKH-43 fills it, see "Spend limits" below).
6. Sends the request through the transport. At most one retry, and only when
   the call is `repeatable` and the failure cannot have been billed: a
   connection error before any response, or a transient provider error whose
   answer cost 0. Never after a timeout.
7. Parses the answer, then writes the ledger entry, the charge, both daily
   rollups, the cache row and settles the reservation in one database
   transaction.

### Cache

Scoped per project, never shared: a cache hit is instant and costs nothing,
which would tell one project what another one researched. Postgres is the
store (`provider_response_cache`), Redis holds a hot copy for payloads up to
256 KB. `allkeys-lru` may evict the Redis copy at any time; the Postgres row
is what was paid for. A Redis lock makes ten parallel identical requests one
provider call. The lifetime comes from the feature key
(`shared/utils/provider-features.ts`); measured data (rank tracking, search
volume) is never cached.

### Ledger: two amounts

- The **actual provider cost** is what the instance pays, once per billed call
  or task (`provider_cost_entries`). It is the value the provider reported,
  never a price from our price table.
- The **charged amount** is what a project is charged, once per project and
  task (`provider_charges`). A shared task is charged in full to every project
  that tracks it, at that project's own depth; nothing is divided. The charges
  add up to more than the actual cost whenever a unit has more than one tracker,
  and the difference is margin.
- Sums are read from the daily rollups (`provider_cost_daily` for charges,
  `provider_actual_daily` for the actual cost), written in the same transaction
  as every entry. Limits and admin views never sum the ledger.
- Ledger rows are kept 24 months, rollups for good.

### Errors

`ProviderError extends ServiceError` carries a public `code`:
`provider_not_configured` (503), `provider_out_of_balance` (503),
`provider_rate_limited` (429), `provider_timeout` (504), `provider_failed`
(502). `handleServiceError` and the MCP error boundary forward the code; the
provider's message stays internal. `classifyDataForSeoStatus` is the one
mapping from provider status codes (checked against the provider's error list
on 2026-12-11).

## Spend limits (RANKH-43)

Three limits, all unset on a fresh instance, which refuses nothing:

| Scope            | Counts                                                  | Set in                                   |
| ---------------- | ------------------------------------------------------- | ---------------------------------------- |
| `project_month`  | what the project was **charged** this UTC month         | `project_spend_limits`, else the default |
| `instance_day`   | the provider's **actual** cost this UTC day, all scopes | `instance_settings`                      |
| `instance_month` | the provider's actual cost this UTC month, all scopes   | `instance_settings`                      |

- A task shared by several projects is charged in full to each of them but costs
  the provider once. The project limit therefore counts charges and the
  instance limits count actual cost, so a shared task is counted once there.
- `reserve` runs in one transaction behind `pg_advisory_xact_lock(4300043)`. It
  reads the committed sums, adds the open reservations and inserts its own, so
  two parallel requests never both see the same remaining budget. With no limit
  that applies, it takes no lock and stores nothing.
- A reservation lives 15 minutes (`RESERVATION_TTL_MS`); an older one no longer
  counts, and `daily-maintenance` sweeps it. `settle` runs inside the ledger
  transaction, so spent and reserved never count the same money twice.
- Two request classes. `adhoc` (a person asked) stops at the ceiling
  (`spend.adhocCeilingPercent`, default 90 %) of every limit; `scheduled` (the
  nightly rank checks) may use all of it. A person therefore cannot starve the
  nightly run, and the nightly run may use the last 10 % of a limit, so after
  it people can no longer start ad-hoc requests until the limit resets or is
  raised.
- Rank checks are decided per tracker. A project over its limit is left out of a
  unit's payers; the unit is still posted when another tracker is within its
  limit, and the project's day is stored in `serp_day_withheld` so it does not
  see a result it did not pay for (reads filter it before carry-forward). A
  unit nobody can pay for is not posted and not stamped, so the first run that
  fits posts it; the reason is counted in `spend_skips`.
- Mail to the admins at 80 % and 100 % of each limit, once per scope and period
  (`spend:notify:{scope}:{id}:{period}:{threshold}` in Redis). It runs after the
  transaction commits, through the optional `afterCommit` hook of the port.
- Owners see a state (`ok`, `warning`, `reached`) and a scope, and their own
  month's total and limit while `spend.ownersSeeAmounts` is on. Never an
  instance amount.
- `spend_limit_reached` is a 402 with `{ code, scope, limitUsd, committedUsd,
requestedUsd }`. The MCP boundary answers with a fixed message per scope and no
  amounts.

### Relation to the owner's monthly SERP budget (PR #133)

The budget of `server/services/serp/budget.ts` (`monthlyBudgetUsd`, answer 409
`serp_budget_exceeded`) is a forecast gate: when the owner adds keywords, or
reactivates or speeds up rows, it compares the typical monthly forecast with
the owner's figure. The spend limits are the other half: realized spend, held
at execution time, per project and for the whole instance, answer 402
`spend_limit_reached`. The owner budget says "this plan is too expensive", a
spend limit says "no more money is spent this period". Both stay; neither
replaces the other.

## Consequences

- A new paid feature is one definition plus one feature key. Caching, cost
  capture, limits and errors come with the gateway.
- The `provider` column exists on every table; a second provider adds a
  transport and a definition, not a second ledger.
- Replaces the sentence "no live endpoint" in
  `server/workers/lib/serp/provider.ts` and in
  `docs/superpowers/specs/2026-07-15-dataforseo-serp-provider-design.md`.
- Credentials and the HTTP transport live in
  `server/infra/provider/dataforseo-http.ts`. It is the only file allowed to
  call `fetch` for the provider (see ADR-011 for the lint rule).

## Not decided here

- The confirm step in the UI (RANKH-43 delivers the `CostEstimate` it needs).
- User-facing prices and billing (RANKH-12 stays cancelled).
