# Whatlang Cloudflare Workers isolated spike

This is a research-only Rust/WASM compatibility and accuracy experiment. It does not modify or import into production W03.

## Candidate

- Upstream: https://github.com/greyblake/whatlang-rs
- Crate version: `whatlang = 0.18.0` (MIT)
- Pure Rust trigram language identification, with a built-in confidence value and `is_reliable()` flag.
- Upstream language inventory: 70 languages. Current LuckRead mapping covers 46 of 53 product locales; unsupported locales are not silently mapped to another language.
- Missing LuckRead locales: Malay (`ms`), Albanian (`sq`), Cebuano (`ceb`), Icelandic (`is`), Irish (`ga`), Kazakh (`kk`), and Swahili (`sw`). Icelandic is included in the FLEURS/MASSIVE evaluation set but is expected to be outside Whatlang's supported inventory.

## Runtime approach

The wrapper exports a small C ABI from `wasm32-unknown-unknown` and packs ISO 639-3 code, confidence, and upstream reliability into a 64-bit result. The Worker instantiates the precompiled WASM directly; no Emscripten or browser Worker loader is used.

## Benchmark

Uses the shared pinned FLEURS/MASSIVE held-out benchmark runner from `experiments/w03-fasttext-workers/run-fleurs.mjs`. The runner reports raw top-1 accuracy, built-in reliability coverage, confidence-threshold curves, per-locale metrics, false accepts, length buckets, and confusion pairs. Unsupported locales are retained in the benchmark and count as misses/abstentions.

This benchmark is diagnostic only. A passing workerd compatibility check does not admit Whatlang to production. Its 46/53 locale coverage is already insufficient as a standalone detector; the experiment measures whether it could contribute to a carefully designed fallback or consensus strategy without adding unacceptable latency or complexity.

## Observed result (2026-12-28)

- Workerd initialization and the shared 53-locale held-out benchmark completed successfully.
- Optimized WASM module: 284,929 bytes.
- Held-out top-1 accuracy: 85.245% (4,518/5,300).
- Built-in reliability coverage: 83.660%; 315 of 4,434 accepted samples were wrong (7.104% false-accept rate).
- At confidence >=0.95, false-accept rate remained 7.006%; raising the threshold barely changed the result.
- Seven unsupported locales (ceb, ga, is, kk, ms, sq, sw) each scored 0/100 correct. The reliability flag still accepted many wrong predictions, including 93 Malay, 84 Cebuano, and 75 Kazakh samples.
- The Russian ISO 639-3 mapping was corrected before the final run.

**Decision: not admitted, including as a fallback.** Despite its compact WASM size and successful workerd execution, its per-locale failures and false-accept behavior are worse than the FastText experiment. No production W03 code is changed.