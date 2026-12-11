# ADR-011: Outbound requests to user-supplied URLs

## Status

Accepted (2026-12-04)

ADR-010 covers live calls to the data provider.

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
`server/`, except for one file: `server/infra/provider/dataforseo-http.ts`, the
transport to a fixed first-party endpoint (see ADR-010). The Browserless client needs no entry
because it does not call `fetch`; it talks over a DevTools WebSocket (see
Rendering).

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

The worker runs Lighthouse itself, against a browser in Browserless that it is
connected to. Browserless's `/performance` endpoint is not used: it runs
Lighthouse against a browser nothing else can reach, so only the URL handed to it
could be checked.

- Each run is a child process (`server/workers/lighthouse-child.ts`) that gets
  `NODE_ENV` and `PATH` of the worker's environment and no secrets. Lighthouse
  cannot run twice in one process, and its processing would stall other jobs. At
  most two run at once.
- Request pausing is turned on for the whole browser before a page exists, with
  the same URL check as for rendering. A run whose page itself leads to a refused
  URL fails.
- The browser is closed once Lighthouse has gathered what it needs, before it
  scores it: a busy process answers no paused requests.
- `robots.txt`, `llms.txt`, source maps and the like are loaded by Lighthouse
  over the DevTools protocol, and such a load is never paused. The child replaces that one
  method (`Fetcher.fetchResource`) with `safeFetch`. `lighthouse` is pinned to an
  exact version, and a unit test fails if an upgrade loads anything over the
  protocol from somewhere else.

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

Lighthouse 13.7.0, against Browserless on Chrome 159, with a test page that
pointed at a canary host in its images, frame, `fetch`, beacon, manifest, icon,
`robots.txt` redirect, `llms.txt` redirect and source map:

|                                  | Canary requests                          |
| -------------------------------- | ---------------------------------------- |
| `/performance`                   | all of them, and a page redirected there |
| Request pausing alone (Chromium) | `robots.txt`, `llms.txt`, source map     |
| What the worker does now         | none                                     |

On that page both ways gave the same four category scores. Runs of a trivial
public page took 8 s and peaked at 300 to 400 MB resident memory in the child.

## Consequences

### Remaining gaps

- **The gaps below apply to rendering and to Lighthouse alike.**
- **DNS rebinding in the browser.** The browser resolves a name again when it
  connects. A name whose answer changes between the check and the connect gets
  through. `safeFetch` is not affected.
- **A killed process releases what it holds.** Measured: when the process that
  pauses requests dies without closing the browser, the browser sends the ones
  still unanswered. This affects a render or Lighthouse run whose worker is
  killed, runs out of memory, or whose child is killed after it did not stop in
  time. A request is only held while it is being checked.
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
That now includes Core Web Vitals runs, which also send every paused request over
that connection.

### Behaviour changes

- Page URLs with another port are no longer fetched (`PORT_NOT_ALLOWED`).
- A page's subresources on other ports are aborted during rendering.
- A page's status always comes from the static fetch.
- Core Web Vitals runs use memory and processor time in the worker, up to two at
  a time, and wait for one another beyond that.
- Each request of a Lighthouse run waits for the worker's answer. The effect on
  measured timings was not visible on one network and was not measured across a
  slower one.
- A `robots.txt`, `llms.txt` or source map on another port, on a refused address
  or above 10 MB counts as not retrievable.

## Alternatives Considered

- **Forward proxy plus an internal network for `browserless`**: covers every
  request, including Lighthouse. Rejected, see above.
- **Checking inside Browserless's `/function` endpoint**: that code runs in the
  browser, which cannot resolve names, so it cannot apply the same check.
- **Following the redirects before handing the URL to `/performance`**: says
  nothing about subresources, scripted navigation or a server that answers the
  browser differently.
- **Browserless's own network blocking**: off in the stock image, and only a
  custom build can turn it on.
- **`blockedUrlPatterns` for Lighthouse**: string patterns cannot express
  address ranges, and any name can point at an internal address.

## Related

- [ADR-004](./ADR-004-dedicated-workers-process.md): the workers process that
  makes these requests
- [ADR-007](./ADR-007-adaptive-rendering-detection.md): when a page is rendered
