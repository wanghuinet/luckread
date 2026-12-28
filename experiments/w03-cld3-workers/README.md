# W03 CLD3 Cloudflare Workers isolated spike

This directory evaluates the published `cld3-asm@4.0.0` package in an isolated Wrangler/workerd Worker. It is not a production dependency and must not be imported by W03 runtime code.

The package uses an older Emscripten-generated CLD3 module and `emscripten-wasm-loader`. The experiment deliberately tests the package's actual package exports/browser mapping and runtime initialization in workerd rather than assuming browser compatibility implies Worker compatibility.

CI installs the exact package version, bundles it with Wrangler, starts local workerd, and evaluates the existing 53-locale smoke corpus, 16 confusion-pair samples, and short-text probes. The results are diagnostic only; the corpus is not statistically representative or held out.

No W03 production source, route, dependencies, runtime configuration, R2, Neon, secrets, or deployment are changed. A successful workerd smoke test is not detector admission; production admission still requires a representative multi-sample corpus, calibrated abstention, and CPU/memory/startup measurements.
