# AUTH-001 Registration Fingerprint Key Operations

Status: REQUIRED BEFORE W01 REGISTRATION FINGERPRINT OR W02 REGISTRATION/LOGIN ABUSE CODE IS DEPLOYED

## Purpose

W01 stores a keyed HMAC of the canonical registration request instead of an unkeyed digest. The password remains part of the canonical payload so idempotency still distinguishes different credentials, but a database-only disclosure does not provide an offline password-candidate verifier.

## Secret

- Binding: `REGISTRATION_FINGERPRINT_KEY_K1`
- Runtime: W01 Payload Worker and W02 Identity Worker each require an independently generated secret value under this binding name.
- W01 uses its value for AUTH-001 request fingerprints. W02 uses its separate value for registration abuse pseudonyms and account-spray pseudonyms.
- Never copy the W01 secret value into W02 or reuse the same random value across Workers.
- Minimum: 32 random bytes; generate 64 hexadecimal characters.
- Never put the value in `vars`, source code, GitHub Actions logs, Neon, or application logs.
- Use a different random value for production, staging, preview, and local development.
- Do not reuse `PAYLOAD_SECRET`, Better Auth's secret, Resend credentials, or any other application secret.

Generate a value locally:

```sh
openssl rand -hex 32
```

Configure it out-of-band for each Worker and environment using that Worker's selected Wrangler config. For W01, for example:

```sh
wrangler secret put REGISTRATION_FINGERPRINT_KEY_K1 --config workers/W01-payload/wrangler.neon.jsonc
```

The command prompts for the secret; do not paste the value into GitHub, this conversation, or a deployment log. Repeat separately for W02 using its config (for example, `workers/W02-identity/wrangler.jsonc`) and a different generated value.

## Compatibility and rollout

- Existing unprefixed 64-character SHA-256 fingerprints are read-only compatible until their existing 24-hour AUTH-001 expiry.
- All new reservations write `hmac-sha256:k1:<hex>`; no fallback to unkeyed writes is permitted.
- If the secret is missing or shorter than 32 bytes, W01 returns a generic 503 before reserving an envelope or calling W02. Registration fails closed.
- Set the corresponding independent secret in every target Worker environment and verify presence through a secret-presence-only deployment check before deploying code that depends on it. Never print or fetch either value.
- No database migration is required: `payload_hash` is already a string column and accepts the versioned prefix.

## Rotation

Do not overwrite K1 in place while unexpired K1 envelopes may exist. A future K2 rotation must:
1. Add a K2 secret and support dual-read of K1 and K2 formats.
2. Write only K2 fingerprints.
3. Retain K1 for at least the maximum 24-hour envelope TTL plus deployment overlap for W01.
4. For W02 account-spray pseudonyms, retain K1 and support dual-key lookup/clear for the full 30-day budget-row retention window plus deployment overlap; rotating the secret in place must not silently reset account failure budgets.
5. Remove K1 only after all W01 K1 envelopes and W02 K1 account-spray rows have expired, dual-read telemetry confirms no K1 reads, and the W02 rollout is complete.

No secret provisioning, deployment, Neon data change or production registration test is authorized by this document update. The W02 secret's target-environment presence remains a separately gated operational check.
