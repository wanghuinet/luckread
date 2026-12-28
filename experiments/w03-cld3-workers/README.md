# W03 CLD3 Cloudflare Workers isolated spike

This directory evaluates the published `cld3-asm@4.0.0` package in an isolated Wrangler/workerd Worker. It is not a production dependency and must not be imported by W03 runtime code.

The package uses an older Emscripten-generated CLD3 module and `emscripten-wasm-loader`. The experiment deliberately tests the package's actual package exports/browser mapping and runtime initialization in workerd rather than assuming browser compatibility implies Worker compatibility.

CI installs the exact package version, bundles it with Wrangler, starts local workerd, and evaluates the existing 53-locale smoke corpus, 16 confusion-pair samples, and short-text probes. The results are diagnostic only; the corpus is not statistically representative or held out.

No W03 production source, route, dependencies, runtime configuration, R2, Neon, secrets, or deployment are changed. A successful workerd smoke test is not detector admission; production admission still requires a representative multi-sample corpus, calibrated abstention, and CPU/memory/startup measurements.

The local workerd runtime date is pinned to `2026-12-17`, matching the bundled runtime supported by the pinned Wrangler `4.177.0`. This is a test-harness compatibility pin only; it does not change or imply any production W03 compatibility-date update. The first CI attempt failed before Worker initialization because Wrangler `4.116.0` bundled a runtime that only accepted dates through `2026-08-06`.

## Isolated upstream compatibility shim

The first actual workerd request exposed `TypeError: runtimeModule is not a function`. Upstream `cld3-asm@4.0.0` imports its Emscripten factory as an ESM namespace object (`import * as runtime`), while `emscripten-wasm-loader@3.0.3` calls it as a function. This spike applies a narrowly scoped, fail-closed postinstall shim to the experiment's installed copy only, changing that import to the default export. It does not patch or fork production dependencies. CI must still prove the patched package initializes and runs in workerd; if the next runtime boundary fails, record it rather than broadening the shim without evidence.

## Final workerd result (2026-12-28)

After pinning Wrangler `4.177.0` and its compatible local workerd date (`2026-12-17`), the runtime starts and the Worker bundle loads. A narrowly scoped postinstall shim also resolves the upstream ESM namespace/default-export mismatch. The first actual detection request then returns `Error: environment detection error`. The 53-locale and confusion corpora are therefore not executed; no accuracy result exists for CLD3 in this spike.

This is a known upstream limitation, not a new generic Workers/WebAssembly limitation: `kwonoj/cld3-asm` issue #135 reported the same `environment detection error` when attempting to run this package in Cloudflare Workers. The maintainer stated that the generated browser bundle relies on Worker interfaces that may not be fully implemented by Cloudflare Workers and that raw WASM would require a separate build via `docker-cld3-wasm`. The package is therefore **not compatible with Cloudflare Workers as-is** and is not admitted for W03. The CI probe treats this exact known error as an expected negative compatibility finding and still fails on any other unexpected error; it never reports corpus success when the corpus was skipped.

Upstream evidence: https://github.com/kwonoj/cld3-asm/issues/135
