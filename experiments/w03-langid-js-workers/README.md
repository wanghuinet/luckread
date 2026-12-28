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

## Observed result (2026-12-28)

- Workerd initialization passed. Model SHA-256: 0191bf4badd5e2e4f6c9ad704d0d24bf1c6f97232c3eba7be96966357054024d.
- Model bytes: 14,033,305; generated bundle bytes: 14,036,677; Wrangler upload: 13,709.31 KiB, gzip: 2,340.15 KiB.
- Held-out top-1 accuracy: 91.566% (4,853/5,300).
- At softmax >=0.55: 99.226% coverage, 418 accepted-wrong, 7.948% false-accept rate.
- At softmax >=0.95: 95.038% coverage, 306 accepted-wrong, 6.075% false-accept rate.
- Weak locales: Cebuano 0/100, Burmese 0/100, Uzbek 0/100, Malay 39/100, Javanese 70/100.
- Largest confusions: Cebuano -> Tagalog (100), Malay -> Indonesian (61), Burmese -> Chinese (40), Burmese -> Khmer (36), Uzbek -> Indonesian (22).

**Decision: not admitted.** Workerd compatibility and bundle size are acceptable in this experiment, but detection quality and abstention are not.