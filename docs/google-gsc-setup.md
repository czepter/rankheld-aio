# Google Search Console Setup

For Google Analytics 4, which has its own consent and redirect URI, see [google-analytics-setup.md](./google-analytics-setup.md).

This app uses Google OAuth to connect a user's Google Search Console account, then shows a property selection page before any GSC property is linked or synced.

Official references:

- Google OAuth client setup: <https://support.google.com/cloud/answer/6158849>
- Google web server OAuth flow: <https://developers.google.com/identity/protocols/oauth2/web-server>
- Google OAuth consent screen: <https://developers.google.com/workspace/guides/configure-oauth-consent>
- Google Search Console API: <https://developers.google.com/webmaster-tools/search-console-api-original/v3/>

## 1. Create Or Select A Google Cloud Project

1. Open <https://console.cloud.google.com/>.
2. Create a new project or select the project used for Rankheld.
3. Make sure billing/organization policies allow OAuth clients for the project.

## 2. Enable The Search Console API

1. Go to **APIs & Services**.
2. Open **Library**.
3. Search for **Google Search Console API**.
4. Enable it for the selected project.

## 3. Configure OAuth Consent

1. Go to **Google Auth Platform** or **APIs & Services > OAuth consent screen**.
2. Choose the audience:
   - **Internal** if only users inside your Google Workspace should use it.
   - **External** for normal customer/user accounts.
3. Fill in app name, support email, developer contact email, and app domain fields.
4. Add the scopes used by this app:

```text
https://www.googleapis.com/auth/webmasters.readonly
https://www.googleapis.com/auth/userinfo.email
```

These two scopes are enough for everything the app does with Search Console, including URL inspection (the index status of single pages): the inspection method accepts the read-only scope, so no wider scope and no new consent review is needed.

URL inspection has its own quota, counted per Search Console property: 2,000 inspections a day and 600 a minute (checked against the published usage limits on 2026-12-11). Rankheld keeps its own count per property, leaves 500 of the day's inspections to people and agents (the nightly check stops there), and treats a quota answer from Google as final.

For local/testing mode, add every Google account that should be allowed to connect GSC as a test user.

## 4. Create OAuth Credentials

1. Go to **Google Auth Platform > Clients** or **APIs & Services > Credentials**.
2. Create an OAuth client.
3. Choose application type **Web application**.
4. Add the authorized redirect URI.

Local development:

```text
http://localhost:9999/api/gsc/oauth-callback
```

Production:

```text
https://YOUR_APP_DOMAIN/api/gsc/oauth-callback
```

The redirect URI must match exactly. `localhost` and `127.0.0.1` are different for OAuth redirect matching.

5. Save the generated **Client ID** and **Client secret** immediately. Google may only show/download the client secret at creation time.

## 5. Configure `.env`

Set these values in `.env`:

```bash
BETTER_AUTH_URL=http://localhost:9999

GOOGLE_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-oauth-client-secret

OAUTH_STATE_SECRET=replace-with-random-secret
GSC_TOKEN_ENC_KEY=replace-with-64-hex-char-key
```

For production:

```bash
BETTER_AUTH_URL=https://YOUR_APP_DOMAIN
```

Generate local secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Use the first output for `OAUTH_STATE_SECRET`.
Use the second output for `GSC_TOKEN_ENC_KEY`.

`GSC_TOKEN_ENC_KEY` must be exactly 32 bytes encoded as 64 hex characters because the app encrypts Google refresh tokens with AES-256-GCM.

## 6. Run Migrations And App

With Postgres and Redis already running:

```bash
pnpm db:migrate
pnpm dev
```

The local app should be available at:

```text
http://localhost:9999
```

## 7. Test The Flow

1. Register or log in.
2. Create a project/property.
3. Open the project.
4. Click **GSC verbinden**.
5. Complete Google consent.
6. The callback should redirect to the property selection page:

```text
/project/:projectCuid/gsc-select?connectionId=:connectionId
```

7. Select the verified Search Console property manually.
8. Confirm the backfill window.

The app should then link the selected property and queue GSC backfill jobs. It intentionally does not auto-select a property.

## Troubleshooting

`redirect_uri_mismatch`

The redirect URI in Google Cloud does not exactly match the app's callback URL. Check protocol, host, port, path, and trailing slashes.

`OAUTH_STATE_SECRET not configured`

Set `OAUTH_STATE_SECRET` in `.env` and restart the dev server.

`GSC_TOKEN_ENC_KEY not configured`

Set `GSC_TOKEN_ENC_KEY` in `.env` and restart the dev server.

`Invalid key length`

Regenerate `GSC_TOKEN_ENC_KEY` as 32 random bytes encoded as hex:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

No properties are shown on the selection page

Check that:

- The Google account has access to Search Console properties.
- The Search Console API is enabled.
- The app has the `webmasters.readonly` scope.
- The connected properties are verified in Google Search Console.

Google does not return a refresh token

The app requests `access_type=offline` and `prompt=consent`. If Google still does not return a refresh token, remove the app's previous access from the Google account permissions page and reconnect.
