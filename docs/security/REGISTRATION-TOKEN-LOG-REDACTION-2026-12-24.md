# Registration token query-string redaction — 2026-12-24

## Finding

The public W01 email-verification completion route accepts a single-use Better Auth token in the `token` query parameter and forwards it to W02 over the private `W02_AUTH` Service Binding. W02's Better Auth verification/reset flows also use token-bearing URLs.

Cloudflare Workers invocation logs include the request URL and parsed query parameters. Cloudflare documents that `observability.redact_query_string` removes query strings from request URLs in logs and traces and defaults to `false`. Its heuristic parameter-name redaction is useful defense-in-depth but is not a substitute for removing all query strings.

Read-only production settings on 2026-12-24 showed W02 invocation logs enabled and persisted, with `redact_query_string=false`. This is a configuration exposure risk; it is **not evidence that a verification token was actually disclosed or retained in a log**.

## Change in this PR

- Set `observability.redact_query_string=true` in the production W01 and W02 Wrangler configurations.
- Preserve W02 observability and invocation logs; do not disable security telemetry.
- Add a configuration regression assertion and run it in W02 package validation.
- Add a W02 post-deploy, read-only Cloudflare settings check. It verifies the redaction flag and never retrieves secret values.
- No production Worker settings, secrets, deployments, traffic, DNS, WAF or database were changed by this PR.

## Evidence and limits

- W01 verification token source: `workers/W01-payload/src/app/api/v1/auth/verification/complete/route.ts`.
- W02 receives the forwarded token on Better Auth `/api/auth/verify-email`; password reset links are also token-bearing.
- Cloudflare docs: [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) and [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/).
- Exact current production setting observed before this PR: W02 `redact_query_string=false`; W02 invocation logs enabled, persisted and sampled at 100%.
- Required follow-up: the configuration must be deployed through the separately authorized W02/W01 workflows; post-deploy readback must pass. This PR does not perform deployment.


## Production deployment closeout — 2026-12-24

The required configuration is now deployed on both production Workers at 100% traffic, from protected-main source SHA `357a629dd31fa416aa4d861f99ba105b7ef261a6`:

- W01 workflow [#51633762114](https://github.com/wanghuinet/luckread/actions/runs/51633762114), active version `a4e234e5-98d2-44db-922f-94bf7bda59f2`.
- W02 workflow [#51634745300](https://github.com/wanghuinet/luckread/actions/runs/51634745300), active version `370b7404-1884-4306-acca-5ba04ee6eb2c`.
- Both production settings readbacks confirm `observability.enabled=true`, `logs.enabled=true`, `redact_query_string=true`, and `traces.enabled=false`.
- W01 and W02 deployment postflights independently verified query-string redaction. W02 reported `W02_QUERY_STRING_REDACTION=VERIFIED; SECRET_VALUES_READ=false`.

This closes the deployment follow-up for the query-string redaction control. It does not establish that no token was historically logged, nor does it close the broader V1 security review, request-level monitoring, or incident-response gates. Secret values were not read; no database or unrelated production configuration was changed.
