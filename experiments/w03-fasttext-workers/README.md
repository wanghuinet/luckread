# FastText Cloudflare Workers isolated benchmark

This directory contains a research-only pure-Go FastText detector compiled to WASM and executed inside local Cloudflare workerd. It is not imported by production W03 code.

## Existing smoke diagnostics

`run-corpus.mjs` runs the original 53-locale one-sentence smoke corpus, 16 hand-authored confusion pairs, and short/no-content probes. Those samples are useful regression checks but are not a representative accuracy benchmark.

## Multi-sample held-out benchmark

`run-fleurs.mjs` downloads public text metadata at immutable dataset revisions, deduplicates repeated speaker recordings by sentence ID and samples 100 unique entries per locale from development and held-out test splits, uses pinned PyArrow to extract MASSIVE text fields, sends text in bounded batches to the local workerd endpoint, and prints only aggregate metrics (never utterance text).

- Google FLEURS revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd`: 50 LuckRead locales from `dev.tsv` and `test.tsv`. The benchmark uses only transcript columns, never audio. Product aliases are normalized explicitly: `fil -> tl`; `zh` uses Mandarin; `tw` is evaluated separately from MASSIVE Traditional Chinese.
- Amazon MASSIVE 1.1 revision `cf8448dca459d700b8a250b270e57f6d1444bf3e`: the pinned `all/massive-validation.parquet` and `all/massive-test.parquet` files, filtered by locale for `sq-AL`, `zh-TW`, and `is-IS` provide Albanian, Traditional Chinese, and Icelandic short utterances.
- Combined coverage: all 53 LuckRead locale IDs; FLEURS contributes up to 100 per locale per split (minimum 25); MASSIVE contributes 100 per locale per split. Actual per-locale and total counts are printed by CI..
- FLEURS and MASSIVE are CC BY 4.0. Their source links and attribution are recorded in the W03 detector admission document. CI downloads data transiently; no raw dataset or text is stored in this repository.

The report includes overall and per-locale accuracy, score-threshold curves, accepted-wrong counts, coverage, false-accept rate, length buckets, and top confusion pairs. The 0.55 line is diagnostic only. No production threshold is selected, and no model is admitted by a green CI result.

## Limitations

FLEURS consists of read-speech transcripts based on parallel benchmark sentences; MASSIVE consists of localized voice-assistant utterances. They are independent multi-sample diagnostic sources, not a complete proxy for social posts, creator captions, mixed-language text, or all real user-generated content. Passing this benchmark is necessary evidence, not sufficient production admission.

## Reproducibility

The model source, model revision, SHA-256, Go/WASM build, Wrangler runtime, dataset revisions, and sample selection are pinned in the workflow and runner. The benchmark runs in CI only; no Cloudflare credentials or production resources are used.


## Observed benchmark result (2026-12-28)

The final CI run completed with 5,300 development and 5,300 held-out test samples across all 53 locale IDs.

- Held-out raw top-1 accuracy: 94.623% (5,015/5,300).
- At raw score >= 0.55: 89.264% coverage, 85 accepted-wrong, 98.203% accepted precision.
- At raw score >= 0.95: 62.226% coverage, 2 accepted-wrong (Azerbaijani → Turkish; Icelandic → Danish), 99.939% accepted precision.
- Per-locale accuracy at 0.55: Malay 32%, Croatian 63%, Javanese 65%, Uzbek 65%, Icelandic 84%, Swahili 85%.
- Most frequent confusion: Malay → Indonesian (52 held-out samples).
- Text <=20 Unicode code points: 83.212% accuracy and 6.723% false-accept rate at 0.55.

**Decision: FastText remains research-only.** The overall score masks severe language-specific failures. Raising the score threshold leaves some languages with zero accepted coverage and still permits high-score errors. Do not use a single global raw-score threshold as production source-language detection policy.
