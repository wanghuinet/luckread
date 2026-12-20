# @luckread/miniapp-sdk

Initial P0 typed facade for the LuckRead MiniApp host bridge.

- Calls are dispatched only through an explicitly injected host bridge.
- Unsupported capabilities and missing grants fail closed.
- Permission requests and platform-mediated sharing can be initiated without a standing grant; the host must still enforce user gesture, consent, and policy.
- The SDK does not expose database, object-storage, Worker-binding, Queue, secret, or internal-service access.

This package is a client SDK foundation, not a MiniApp runtime, sandbox, build service, release pipeline, or proof of production host integration. The host bridge implementation and end-to-end compatibility remain separate acceptance gates.
