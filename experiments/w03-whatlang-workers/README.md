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
