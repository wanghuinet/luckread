# langid.js Cloudflare Workers isolated spike

Research-only evaluation of the original JavaScript port of langid.py in local Cloudflare workerd. No production W03 code or configuration is changed.

## Candidate

- Upstream: https://github.com/saffsd/langid.js
- Pinned upstream commit: `92b670ec3bed2aae5a6ba4c6321a169493dd7033` (2014 snapshot).
- Full 97-language model; explicit LuckRead mapping covers 52/53 locales after mapping Norwegian Bokmål `nb -> no` and Filipino/Tagalog `tl` to the existing `fil` alias. The only missing LuckRead locale is Cebuano (`ceb`).
- JavaScript implementation uses byte n-grams and typed arrays; no native module, Python runtime, or Emscripten loader.
- The upstream LICENSE is a BSD-style redistribution license; the exact notice is retained in `LICENSE.langid.js`.

## Runtime and model handling

The 14 MB upstream model is fetched only during CI from the pinned source commit, SHA-256 recorded, and concatenated with the classifier into a single Worker module. No model blob is committed to this repository and no runtime network fetch is used. The classifier's console logging is removed from the generated experiment bundle. The full model may exceed Cloudflare's Worker script-size budget; Wrangler dry-run is the admission check.

The model's softmax over returned log-probabilities is a diagnostic score only, not a calibrated production probability. The benchmark runner also records the top-vs-second log-probability margin.

## Benchmark

Reuses the pinned FLEURS/MASSIVE 53-locale benchmark runner from `experiments/w03-fasttext-workers/run-fleurs.mjs`. It reports overall and per-locale accuracy, confidence-threshold curves, false accepts, length buckets, and confusion pairs. Unsupported Cebuano remains in the benchmark and counts as a miss.

Passing the workerd probe is not production admission. A candidate must meet per-locale quality, abstention, bundle-size, and runtime resource requirements.
