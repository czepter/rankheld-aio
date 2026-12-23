# Google Analytics 4 Setup

Google Analytics is one of the analytics sources a project can read; Matomo, Plausible and Umami are described in [analytics-sources.md](analytics-sources.md).

Rankheld can read the organic-search part of a Google Analytics 4 property. The connection is separate from the Search Console connection: it has its own consent screen, its own redirect URI and its own stored token. A project can have Search Console without Analytics and the other way round.

Official references:

- Analytics Data API: <https://developers.google.com/analytics/devguides/reporting/data/v1>
- Analytics Admin API: <https://developers.google.com/analytics/devguides/config/admin/v1>
- Google OAuth web server flow: <https://developers.google.com/identity/protocols/oauth2/web-server>
- OAuth app verification: <https://support.google.com/cloud/answer/13463073>

## Who May Connect

In the closed test only accounts with the instance role `admin` may connect an
analytics source (Google Analytics, Matomo, Plausible or Umami). Everyone else
sees no analytics area unless a property already has a source or stored days.
Existing connections keep syncing, and their data, reports and disconnect work
for everyone. No reconnect mail goes to an owner who may not connect.

To open it for everyone, switch on "All users may connect analytics" under
Admin, Settings (instance setting `analytics.connectForEveryone`). It takes
effect at once, without a rebuild.

## 1. Enable The APIs

In the same Google Cloud project that holds the Search Console OAuth client, open **APIs & Services > Library** and enable both:

- **Google Analytics Data API** (reports)
- **Google Analytics Admin API** (listing the properties of the connected account)

## 2. Add The Scope To The Consent Screen

Add the read-only Analytics scope next to the existing ones:

```text
https://www.googleapis.com/auth/analytics.readonly
https://www.googleapis.com/auth/userinfo.email
```

**Unverified:** whether Google treats `analytics.readonly` as a sensitive scope and whether adding it to an already verified OAuth client triggers a new verification review (privacy policy text, a demo video of the consent flow, justification of the scope) was not confirmed from an official page when this was written. Check the scope's classification on the consent screen's **Data access** page and in the verification centre before the first production consent. Until the app is verified, only listed test users can connect Analytics.

The Search Console consent keeps asking for `webmasters.readonly` only. The two flows never share a scope list, and a state signed for one flow is refused by the other.

## 3. Add The Redirect URI

Add a second authorized redirect URI to the existing web OAuth client:

```text
http://localhost:9999/api/analytics/oauth-callback
https://YOUR_APP_DOMAIN/api/analytics/oauth-callback
```

The client id, the client secret, `GSC_TOKEN_ENC_KEY` and `OAUTH_STATE_SECRET` are the ones used for Search Console. Refresh tokens are encrypted with the same AES-256-GCM format.

## 4. What Is Read And Stored

Only aggregated, organic-search data. The channel group `Organic Search` is the only one ever requested for the stored data. Nothing at user level is read: no user ids, client ids, user properties, demographics or per-visitor events. A test checks every request the sync and the reports can send against an allow-list of dimensions and metrics.

Stored per day (hypertables `analytics_daily` and `analytics_daily_landing_page`):

- sessions, active users, engaged sessions, key events and revenue per day
- the same per host and landing page, matched to the pages Rankheld knows

The engagement rate is never stored: it is engaged sessions divided by sessions, computed when read.

The first sync backfills 14 months, month by month. A backfill that failed or got lost is queued again by the nightly run (status `failed`, or `queued` for more than an hour, or `running` for more than three hours), and it resumes: months already stored are not fetched again, only the month of the last stored day and everything after it. A reconnect of the same property works the same way, so it keeps the stored days and fetches only the missing months. After that a daily job at 04:30 refetches five days (today and the four before it: it starts three days before the day of the last successful run), because recent days still change in Google. Rows older than that are not touched again.

Seven further reports are fetched live from Google and kept for an hour in Redis: page performance, key events, acquisition, ecommerce, site search, audience and measurement health. They are not stored.

## 5. Limits To Expect

- **Quota:** the Data API limits requests per property and per hour. Rankheld spends at most 200 requests per hour per property. Google's own quota error and Rankheld's per-property limit are told apart: `analytics_quota_exceeded` ("Analytics-Kontingent erreicht, bitte später erneut") for Google, `analytics_rate_limited` for the local limit. Both carry the text in German and English in `data.messages`.
- **Sampling, thresholds and the "(other)" row:** Google may sample large requests, hide small counts for privacy (thresholding) and fold rare values into one `(other)` row. Rankheld records which of these happened in the last sync and shows it next to the figures.
- **Time zone:** Google reports days in the property's time zone. "Today" for the sync windows is the day in that zone, not in UTC.
- **Delay:** Google needs up to about a day to finalise a day's data, so the latest figures can change. That is why the daily job refetches five days.
- **Landing pages:** Google reports a host and a path, not a URL. Rankheld lowercases both, drops `www.`, the query string and a trailing slash, then matches the result to a known page. Rows that match nothing stay listed as unmatched and are re-matched after page discovery.

## 6. Disconnecting

`DELETE /api/projects/[cuid]/analytics-connect` with `{ "deleteData": true | false }`.

- `deleteData: true` removes the stored rows and the property link.
- `deleteData: false` keeps the stored rows, marks the project disconnected and stops the sync.
- In both cases the tokens are deleted when no other project uses the same connection. Deleting a project, or the user, removes the token and the data.

**The grant at Google is revoked only when nothing else of the user depends on it.** Analytics and Search Console share one OAuth client, and Google's revoke ends the user's whole grant to that client, so revoking for an analytics disconnect would cut off Search Console too. Rankheld therefore calls Google's revoke only when the user has no Search Console connection and no other analytics connection that a project uses. Otherwise the tokens are only deleted on our side, and the user can remove the app's access on their Google account page.

The same rule applies when a consent ends without a property: a consent that lacks the analytics scope is not stored, and its token is revoked only if the rule allows it.

Old consents do not pile up. When a project is reconnected, the consent the property used before is deleted, and so is every consent of the user that was never bound to a property and is older than an hour. A consent younger than that may still be waiting for the user to pick a property.

## Storage Notes

The two hypertables are compressed after 30 days. The sync upserts and deletes days that may already lie in a compressed chunk. TimescaleDB supports that from 2.11 on (check the version of the production database), so the code has no special handling; they are slower than writes into uncompressed chunks, which only matters for a long backfill that rewrites old months.

## 7. Authorization Expired

When Google refuses the refresh token, the connection is marked as needing re-authorization, syncs stop for it and one mail goes to the owner. The mail repeats at most once every 30 days per connection. Reconnecting through the same consent flow clears the mark.

## Troubleshooting

No refresh token: the flow requests `access_type=offline` and `prompt=consent`. If Google still returns none, remove the app's access on the Google account permissions page and connect again.

The property list is empty: the Google account needs access to at least one GA4 property, and the Admin API must be enabled in the project.

A quota message appears often: lower the date range or the number of reports, or wait; cached answers are reused for an hour.
