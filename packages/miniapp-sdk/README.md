# @luckread/miniapp-sdk

P0 typed client facade for the LuckRead MiniApp host bridge.

## API surface

- App metadata and host environment; lifecycle subscriptions; in-app navigation.
- Network requests and app-scoped storage.
- User-selected files, temporary files, image/video selection and playback.
- Limited device information and controls; consent-gated clipboard access.
- Platform-mediated sharing, login and user-consent handoff.
- Content reads, social actions, W07 commerce orders/entitlements and analytics events.

## Security boundary

- Calls are dispatched only through an explicitly injected host bridge.
- Missing bridge, unsupported capability and missing grants fail closed.
- Permission prompts, login, consent and share handoff are requests to the host, not self-grants.
- The host must enforce manifest declarations, user gestures, domain allowlists, quotas, data-purpose consent and call-time authorization on every invocation.
- Content/social/commerce operations remain delegated to their existing domain authorities; this SDK creates no direct database, storage, Worker, Queue, secret or internal-service access.
- No browser-global or hidden-endpoint fallback exists.

This package is a typed SDK facade, not the host runtime, sandbox, manifest validator, build service, artifact pipeline, release/review system or production integration. Those remain separate acceptance gates.

## Version compatibility

The host reports `runtimeApiVersion` and its supported capability set through `app.getEnvironment()`. Callers must feature-detect `supportedCapabilities`; a typed method being present in this SDK does not imply that a host version supports or grants it.

### P0 network and storage surface

The facade exposes `network.request`, `network.uploadFile`, `network.downloadFile`, and `network.connectSocket`, plus `storage.getInfo`. All network operations require the host's network capability grant and are dispatched only through the injected bridge. The host remains responsible for HTTPS/domain allowlists, redirect revalidation, quotas, payload limits, timeouts, and socket lifecycle enforcement. Storage quota information is app-scoped and returned by the host; the SDK does not access browser storage directly.
