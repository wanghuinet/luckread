# LuckRead Turnstile official test keys

This guide is for local development and isolated automated tests only. Cloudflare's published dummy keys are public test credentials, not production credentials.

## Test key set

Use the matching Site Key and Secret Key pair:

| Scenario | Site Key | Secret Key |
| --- | --- | --- |
| Always pass | `1x00000000000000000000AA` | `1x0000000000000000000000000000000AA` |
| Always fail | `2x00000000000000000000AB` | `2x0000000000000000000000000000000AA` |
| Duplicate / already spent | `1x00000000000000000000AA` | `3x0000000000000000000000000000000AA` |
| Interactive challenge | `3x00000000000000000000FF` | `1x0000000000000000000000000000000AA` |

Cloudflare test-key Siteverify success responses use hostname `example.com` and omit `action`. W02 accepts this response shape only when `CLOUDFLARE_ENV=development`, `TURNSTILE_TEST_MODE=true`, and the configured secret is one of Cloudflare's three published test secrets. It still requires `success=true`, a valid challenge timestamp, and the existing freshness window. In every other environment W02 continues to require LuckRead's exact trusted hostname and expected action.

## Frontend local configuration

For W01 (Next.js), create `workers/W01-payload/.env.local`:

```dotenv
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
```

For the Expo app, create `app/.env` or the app's ignored local env file:

```dotenv
EXPO_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
```

Both public frontend variables use the Site Key, never the Secret Key. Restart the corresponding dev server after changing them.

## W02 local configuration

Create `workers/W02-identity/.dev.vars` (ignored by Git):

```dotenv
CLOUDFLARE_ENV=development
TURNSTILE_TEST_MODE=true
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
REGISTRATION_FINGERPRINT_KEY_K1=replace-with-a-local-random-32-byte-or-longer-value
```

Generate the local fingerprint key with:

```bash
openssl rand -hex 32
```

Run W02 locally from its directory:

```bash
pnpm exec wrangler dev --local
```

Do not copy `.dev.vars` into GitHub, production Worker settings, or a production deployment. The test secret is intentionally public, but W02 still treats it as a test-only credential and refuses it outside explicit test mode.

## Automated test coverage

W02 unit tests exercise the Cloudflare dummy success response for both registration and login, reject dummy responses in production mode, reject unknown secrets in test mode, and retain the existing wrong-host, wrong-action, expiry, replay, outage, and rate-budget tests.

## Limits of this test mode

These keys prove the widget-to-Siteverify integration and deterministic pass/fail handling. They do not prove LuckRead's real hostname/action binding because Cloudflare omits `action` and returns `example.com` for dummy keys. Real staging credentials and Web/iOS/Android E2E remain required before REG-S3 can be verified.
