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
5. Reserves the estimate at the spend guard (a port; RANKH-43 fills it).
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

- Spend limits, reservations and the confirm step: RANKH-43 (ADR-010 only
  defines the port).
- User-facing prices and billing (RANKH-12 stays cancelled).
