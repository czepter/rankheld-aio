# Bing Webmaster Tools Setup

This app connects a user's Bing Webmaster account with OAuth, then shows a site selection page before any Bing site is linked or synced. One Bing site belongs to one project. Bing data appears in the Search Performance area next to the Google data.

The OAuth client is registered inside Bing Webmaster Tools, not in Azure.

## 1. Register The OAuth Client

1. Sign in to Bing Webmaster Tools with the account that owns the client.
2. Open **Settings > API Access**.
3. Create an **OAuth Client**.
4. Register the redirect URI.

Local development:

```text
http://localhost:9999/api/bing/oauth-callback
```

Production:

```text
https://YOUR_APP_DOMAIN/api/bing/oauth-callback
```

The redirect URI must match exactly, including case and trailing slash. `localhost` and `127.0.0.1` are different for redirect matching.

5. Save the **Client ID** and **Client secret** immediately.

## 2. Configure `.env`

```bash
BETTER_AUTH_URL=http://localhost:9999

BING_CLIENT_ID=your-bing-oauth-client-id
BING_CLIENT_SECRET=your-bing-oauth-client-secret

# Shared with the Google connections, already set if Search Console works.
OAUTH_STATE_SECRET=replace-with-random-secret
GSC_TOKEN_ENC_KEY=replace-with-64-hex-char-key
```

`OAUTH_STATE_SECRET` signs the consent state and `GSC_TOKEN_ENC_KEY` encrypts the stored tokens of every connected provider, Bing included. See [google-gsc-setup.md](./google-gsc-setup.md) for generating them.

Both Bing variables are optional. Without them the connection page shows that Bing is not set up on this server, and existing deployments keep booting.

The app asks for the `webmaster.manage` scope: read access for the data and write access for URL submission. Bing access tokens last about one hour. The app refreshes them on its own and stores the refreshed token.

## 3. Test The Flow

1. Log in and open a project.
2. Open the project settings page **Search Performance**.
3. Click the Bing connect button and complete the Bing consent.
4. The callback redirects to the site selection page:

```text
/project/:projectCuid/bing-select?connectionId=:connectionId
```

5. Select a verified Bing site. The app links it and queues the first sync.

Bing has no way to revoke a token through the API. Disconnecting in Rankheld deletes the stored tokens and Bing data of the project. To remove the access itself, remove the app in Bing Webmaster Tools.

## Troubleshooting

`redirect_uri` mismatch

The registered redirect URI does not match the app's callback URL. Check protocol, host, port, path, case and trailing slash.

No sites are listed

Only verified sites of the signed-in Bing account are offered. Verify the site in Bing Webmaster Tools first, or sign in with the account that owns it.

Submitting URLs is refused with a missing write permission

The Bing account granted read access only. Reconnect Bing in the Search Performance settings and accept the requested permissions.

The connection asks for a reconnect

Bing rejected the stored token, for example because access was removed in Bing Webmaster Tools. Reconnect in the Search Performance settings.
