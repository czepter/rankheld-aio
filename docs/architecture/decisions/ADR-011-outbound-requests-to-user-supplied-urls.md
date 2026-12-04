# ADR-011: Outbound requests to user-supplied URLs

## Status

Accepted (2026-12-04)

ADR-010 is reserved for other work.

## Context

- Users add sites, and the workers then request URLs of those sites: pages,
  sitemaps, `robots.txt`, rendered documents and Lighthouse runs.
- Everything behind such a URL is untrusted: the DNS answer, redirects, response
  headers, response size and, in a browser, every request the page itself makes.
- `browserless` shares a Docker network with `timescaledb` and `redis`.

## Decision

### Requests made by Node

All of them go through `safeFetch` (`server/infra/outbound/`): http and https
on ports 80 and 443 only, no user name or password in the URL, every resolved
address must be public, the connection goes to the address that was checked,
redirects are followed by hand and checked hop by hop, and the body is capped
after decompression. A lint rule bans global `fetch` and `$fetch` under
`server/`, except for the two clients of fixed first-party endpoints.

### Rendering

The worker opens a DevTools connection to Browserless and turns on request
pausing (`Fetch.enable`) on the browser, not on one page, before anything loads.
Each paused request goes through the same URL check as `safeFetch`. A request
that fails the check, or that cannot be checked, is aborted. Analytics
collectors are aborted too.

Each host is looked up once per render. A render may name 200 hosts, and all
renders together run two lookups at a time, so that a page cannot occupy the
worker's DNS threads. At the end of a render, timed out or not, the browser is
closed before the worker disconnects. If the browser does not answer that within
five seconds the worker disconnects anyway, and what the browser then does with
requests it still holds was not tested.

No egress proxy, no new network and no compose change. A forward proxy that
checks at connect time would have closed the gaps below; it was rejected to
avoid operating another service.

A site audit adds rules of its own. Its renders send the audit's user agent.
Every document the page itself loads, redirects included, must be a URL the run
could have fetched (host in scope, not excluded, allowed by `robots.txt`), and a
render that ends elsewhere is discarded. Frames and subresources are held to the
URL check only, not to the audit's rate limit or `robots.txt`.

### Lighthouse

Browserless runs Lighthouse in a child process of its own, against a browser the
worker has no connection to. Only the URL handed to it is checked.

## What was measured

Against Browserless 2.65.0 (Chromium 159), on a private network with a canary
host that logged every connection:

| Request made by the page                              | Paused and checked |
| ----------------------------------------------------- | ------------------ |
| Document, and every redirect hop                      | yes                |
| Images, scripts, stylesheets, preload, prefetch       | yes                |
| `fetch`, XHR, `EventSource`, `sendBeacon`, keepalive  | yes                |
| Cross-origin frames and popups                        | yes                |
| Dedicated, shared and service workers                 | yes                |
| WebSocket handshake, from a page or a worker          | **no**             |
| `preconnect` (opens a TCP connection, sends no bytes) | **no**             |

A `/performance` run whose URL redirected to the canary sent the request there.

## Consequences

### Remaining gaps

- **Lighthouse redirects and subresources are unchecked.** A page can make the
  browser send requests to anything on its network during a Core Web Vitals run.
  Only metrics and scores are stored, so the page's owner learns little from the
  answers, but the requests are sent.
- **DNS rebinding in the browser.** The browser resolves a name again when it
  connects. A name whose answer changes between the check and the connect gets
  through. `safeFetch` is not affected.
- **WebSockets and preconnect** are not seen. A WebSocket handshake is a `GET`
  with upgrade headers, and the page can read nothing from a server that does
  not speak WebSocket.
- **Anything else the hook does not report**, such as WebRTC, was not tested.
- **`timescaledb` and `redis` stay on the same Docker network as
  `browserless`.** For the gaps above, nothing else stands between them.

### Hosted Browserless

With `BROWSERLESS_URL` unset, calls go to `https://api.browserless.io/v1`. The
browser is then outside our network, so these requests cannot reach our hosts;
the check still runs in the worker. The DevTools connection to the hosted
service is **unverified**: it was only tried against a self-hosted container.

### Behaviour changes

- Page URLs with another port are no longer fetched (`PORT_NOT_ALLOWED`).
- A page's subresources on other ports are aborted during rendering.
- A page's status always comes from the static fetch. `/performance` reports no
  status code, so the earlier fallback never produced one.

## Alternatives Considered

- **Forward proxy plus an internal network for `browserless`**: covers every
  request, including Lighthouse. Rejected, see above.
- **Checking inside Browserless's `/function` endpoint**: that code runs in the
  browser, which cannot resolve names, so it cannot apply the same check.
- **Browserless's own network blocking**: off in the stock image, and only a
  custom build can turn it on.
- **`blockedUrlPatterns` for Lighthouse**: string patterns cannot express
  address ranges, and any name can point at an internal address.

## Related

- [ADR-004](./ADR-004-dedicated-workers-process.md): the workers process that
  makes these requests
- [ADR-007](./ADR-007-adaptive-rendering-detection.md): when a page is rendered
