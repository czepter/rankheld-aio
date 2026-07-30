-- Spec 1.4. `gsc_connections.expires_at` is written at OAuth callback and read
-- nowhere, and the review read that as "expiry is only ever discovered
-- reactively". It is — but `expires_at` is the wrong column to fix it with: it
-- holds the ACCESS token's expiry, which is about an hour away at all times
-- and is refreshed automatically. Surfacing it would mean showing every user a
-- permanently-expiring credential, which is worse than showing nothing.
--
-- What actually requires a reconnect is the REFRESH token being revoked, and
-- that is only observable when Google answers AUTH_ERROR. The worker layer
-- already detects exactly that (isGscReauthorizationRequiredError), dead-letters
-- the job and emails the owner once — but nothing persisted it, so the app's
-- own UI could not say a word about it. The email was the entire interface.
--
-- This column is that missing state: set when a worker sees AUTH_ERROR,
-- cleared when the user completes OAuth again.
ALTER TABLE "gsc_connections"
  ADD COLUMN IF NOT EXISTS "reauth_required_at" timestamptz;
