# W03 Source-Language Detector Admission Record

**Record ID:** W03-SOURCE-LANGUAGE-DETECTOR-ADMISSION  
**Date:** 2026-12-28  
**Status:** No detector admitted; production translation remains disabled  
**Owner:** W03-content  
**Governing contracts:** `docs/architecture/GLOBAL-CONTENT-TRANSLATION-CONTRACT.md`; `contracts/translation/W01-W03-CONTENT-TRANSLATION-API-v1.0.md`

## Decision

Do not adopt TinyLD as LuckRead's production source-language detector.

TinyLD is a useful pure-JavaScript candidate for further comparative research, but its currently documented 62-language set does not cover all 53 LuckRead translation locales. The current mapping covers 43 of 53 locale IDs when the product aliases `tw -> zh` and `fil -> tl` are applied. It does not document support for:

- `ms` — Malay
- `sq` — Albanian
- `az` — Azerbaijani
- `ca` — Catalan
- `ceb` — Cebuano
- `hr` — Croatian
- `jv` — Javanese
- `sl` — Slovenian
- `sw` — Swahili
- `uz` — Uzbek

The upstream benchmark's headline accuracy is not sufficient evidence for LuckRead admission: the benchmark page says its evaluated language set is a smaller subset, and its accuracy-by-length discussion explicitly shows that short samples are less reliable. The npm package metadata identifies version 1.3.4 and an old publication date. These are additional maintenance and reproducibility risks, not proof that the algorithm is unusable.

TinyLD is therefore **not** to be wired into W03, and its reported aggregate accuracy must not be represented as a 53-locale LuckRead quality result.

## Canonical 53-locale detector coverage requirement

The detector must recognize the following product locale IDs as source languages, or return an explicit unsupported/uncertain result without guessing:

`en, zh, tw, es, fr, de, pt, ja, ko, ar, hi, id, tr, ru, vi, it, pl, nl, th, fa, bn, ur, ms, fil, sv, no, he, el, sq, az, bg, my, km, ca, ceb, hr, cs, da, et, fi, hu, is, ga, jv, kk, lv, lt, ro, sk, sl, sw, uk, uz`.

Product aliases are explicit and must not inflate the coverage count: `tw` shares the Chinese detector/model language `zh`; `fil` may map to Tagalog `tl` where the detector's language inventory uses that identifier. The detector must return the canonical LuckRead locale identifier after normalization.

## Required admission evidence

A detector candidate may be admitted only after all of the following are checked into the repository and run in CI:

1. **Coverage:** machine-readable mapping and tests for every one of the 53 product locale IDs, including aliases and unsupported handling.
2. **Representative corpus:** held-out, labeled samples for every supported language, with native-script and Latin-script content where applicable. Do not train and evaluate on the same samples.
3. **Length buckets:** separate precision/recall and confusion reporting for very short text, short text, medium text, and long text. Include titles, one-line captions, and full post bodies.
4. **Confusion pairs:** explicit tests for close pairs and multilingual cases, including Spanish/Portuguese, Malay/Indonesian, Serbian/Croatian/Bosnian-adjacent scripts where relevant, simplified/traditional Chinese, and mixed-script text.
5. **Confidence calibration:** confidence must be calibrated against the held-out corpus. A raw top-candidate score is not automatically a probability. The existing `0.55` threshold is unvalidated and must not be treated as an accepted release threshold.
6. **Safe abstention:** empty, numeric-only, URL-only, code-only, too-short, mixed, unsupported, or low-confidence text must return an explicit uncertain result. Never silently guess a source language.
7. **Workers compatibility:** bundle the exact production entry through the repository's actual W03 build, verify ESM/Workers compatibility, inspect bundle-size impact, and measure CPU/memory under the deployed Workers runtime and configured plan limits.
8. **Operational safety:** bounded input, deterministic version identifier, no external network call, no provider secret, and no source text in ordinary logs.

## V1 runtime policy

- Translation is manual-only and OFF by default.
- The user explicitly selects the target language for each manual request.
- The UI display language must not be used as a translation target fallback.
- No automatic translation, background pre-translation, or persisted translation-preference dependency is allowed in this V1 flow.
- Source-language uncertainty must fail closed: return a typed unsupported/uncertain result and keep the original content readable.
- Do not change canonical source content, original storage format, or original content read paths.
- Do not add a new Worker, database, queue, or cache product for language detection.

## Current implementation facts

- W03 has a provider-neutral injected `SourceLanguageDetector` interface and a Cloudflare M2M100 provider adapter.
- M2M100 provider locale mapping has a regression test for the actual Norwegian `source_lang: "no"` invocation.
- No production detector has been admitted or wired.
- Translation service orchestration exists but has no production route call site.
- W03 translation POST/GET routes and W01-to-W03 API invocation are not yet connected.
- R2 live source GET and private translation artifact PUT/GET round-trip evidence is still outstanding.
- Translation remains disabled; this record does not authorize deployment or runtime activation.

## Candidate comparison status

| Candidate | Current evidence | Admission decision |
|---|---|---|
| TinyLD | Pure JS and small compared with native/WASM models; documented 62-language inventory; only 43/53 LuckRead locales covered after aliases; published benchmark evaluates a smaller subset; package release is old | Not admitted |
| franc-min | Broad nominal language inventory, but upstream benchmark reports materially lower accuracy; short-text confidence is not calibrated for LuckRead | Not admitted |
| Nito-ELD | Missing multiple LuckRead locales; published model variants have material memory footprints relative to Worker constraints | Not admitted |
| fastText `lid.176.ftz` + WASM | Official model documents 176 languages and a 917 kB compressed model; its language list covers the 53 LuckRead locales after `tw -> zh` and `fil -> tl`. Candidate JS/WASM wrappers are old/archived, and no verified W03 Workers build, model-loading path, CPU/memory profile, confidence calibration, or 53-locale held-out corpus exists yet. Model license is CC-BY-SA 3.0 and requires review before adoption | Strongest coverage candidate; research only |

This is a decision record, not a permanent rejection of any upstream project. Re-evaluate only with a complete 53-locale implementation and the evidence above.

## References

- TinyLD supported-language inventory: https://github.com/komodojp/tinyld/blob/develop/docs/langs.md
- TinyLD benchmark and text-length discussion: https://github.com/komodojp/tinyld/blob/develop/docs/benchmark.md
- TinyLD API and `detectAll` score semantics: https://github.com/komodojp/tinyld/blob/develop/docs/api.md
- TinyLD package metadata: https://www.npmjs.com/package/tinyld
- Official fastText language-identification model, supported language list, size, and license: https://fasttext.cc/docs/en/language-identification.html
- Official fastText WebAssembly build guide: https://fasttext.cc/docs/en/webassembly-module.html
- Cloudflare Workers WebAssembly runtime guide: https://developers.cloudflare.com/workers/runtime-apis/webassembly/javascript/


## FastText WASM wrapper compatibility review (2026-12-28)

**Candidate reviewed:** `yunsii/fasttext.wasm.js`, repository HEAD `72c72a1462074ea465351596571a4cd87a5f2434` (last pushed 2024-09-17).

**Decision: not compatible with Cloudflare Workers as-is; do not add it as a W03 dependency.**

Source inspection found concrete runtime mismatches:

1. `src/helpers/modules/common.ts` dynamically imports the generated Emscripten module `src/core/fastText.common.js` and configures `locateFile`.
2. The generated Emscripten runtime determines Worker mode using `typeof importScripts === "function"`, and its Worker branch uses `XMLHttpRequest` for binary loading. This is not a Cloudflare Workers-compatible loading contract.
3. `src/models/language-identification/common.ts` assumes a public-origin URL for both the WASM binary and model file.
4. `src/models/language-identification/base.ts` delegates model loading to `FastText.loadModel(url)`; `src/FastText.ts` downloads the model through `fetchFile(url)` and writes it into Emscripten's virtual filesystem. It does not expose a first-class byte-array/model-module injection API for W03's existing R2 adapter or Wrangler module imports.
5. The wrapper's README says Worker support, but does not identify Cloudflare Workers as a tested runtime or provide a Cloudflare-specific integration/test target. Its last source push is 2024-09-17, so the claim is not current runtime evidence.

Cloudflare Workers has a supported and simpler Wasm integration model: import a precompiled `.wasm` module as a `WebAssembly.Module`, then instantiate it with `WebAssembly.instantiate()`. Cloudflare explicitly documents that `WebAssembly.instantiateStreaming()` is unsupported. A correct W03 port would need a deliberate Emscripten loader adaptation (or a small independently maintained ABI wrapper), a model byte injection path, and real Workers runtime tests. Merely changing `wasmPath` to a URL is insufficient.

The candidate's upstream source artifacts are small (the common Wasm binary is 432,293 bytes; generated JS is 122,238 bytes; the official quantized model is 917 kB), but those file sizes do **not** establish model heap usage, isolate peak memory, initialization latency, or per-request CPU. Cloudflare's documented limits include 128 MB per isolate, 64 MiB Worker upload size, and a 1-second startup budget; Wasm allocations count toward isolate memory. Those must be measured in the actual Worker runtime before admission.

### W03 implementation requirements if this candidate is revisited

- Do not patch or vendor the generated Emscripten runtime without a documented reproducible source/build process and license review.
- Prefer a loader that imports a precompiled Wasm module and instantiates it at module scope using the Cloudflare-supported API.
- Inject the model bytes from a controlled, version-pinned artifact path; do not introduce public-origin model fetches, runtime third-party downloads, or arbitrary URL loading.
- Keep one initialized model per isolate where safe; avoid request-scoped reinitialization and concurrent mutation of a shared Emscripten filesystem/model instance.
- Demonstrate deterministic disposal/isolation behavior for concurrent requests or serialize access if the runtime's model wrapper is not re-entrant.
- Add a Worker integration test that exercises real `fetch`, Wasm instantiation, model load, representative predictions, and uncertain/unsupported abstention.
- Record cold-start and warm-request CPU, initialization time, memory peak, Worker bundle size, and 53-locale held-out corpus results.
- Do not enable the detector in the translation service until all admission requirements above are met.

### Cloudflare runtime references

- Wasm module import and instantiation: https://developers.cloudflare.com/workers/runtime-apis/webassembly/javascript/
- Wasm runtime limitations: https://developers.cloudflare.com/workers/runtime-apis/webassembly/
- Worker resource limits: https://developers.cloudflare.com/workers/platform/limits/
- Candidate wrapper source: https://github.com/yunsii/fasttext.wasm.js/tree/master/src

This review does not authorize a dependency, model asset, W03 runtime code change, deployment, or translation activation.


## Alternative candidate: pure-Go fastText port (2026-12-28)

**Candidate reviewed:** `slavabobik/fasttext`, current inspected commit `f0b89dc346a52784856aad696e59f10b2c5393ae` (2026-11-24).

This is a more promising implementation candidate than the Emscripten wrapper:

- Pure Go, no cgo, standard-library-only runtime dependencies.
- Provides `langid.Load(io.Reader)`, so W03 could feed pinned model bytes without a filesystem or third-party URL fetch.
- The upstream README states it builds for WebAssembly and has a `GOOS=js GOARCH=wasm` path available in principle.
- Upstream reports bit-for-bit comparison with the C++ fastText implementation across extensive reference corpora.
- The compressed official `lid.176.ftz` model is 938,013 bytes in the referenced Hugging Face artifact; SHA-256 `8f3472cfe8738a7b6099e8e999c3cbfae0dcd15696aac7d7738a8039db603e83`. The official model is CC-BY-SA 3.0; the Go implementation's source license is MIT. Model attribution/share-alike obligations remain separate and must be included if distributed.

**Accuracy caveat is material:** the upstream README reports `lid.176.ftz` accuracy of 95.6% across its 182,958 Tatoeba sentences, but only 89.0% for samples 1–20 characters and 98.1% for 41–80 characters. It explicitly warns that these figures are optimistic because fastText was partly trained on Tatoeba. It also identifies weak or confused neighboring languages, including Indonesian/Malay and Danish/Norwegian. This is not LuckRead's 53-locale held-out result and does not validate a universal confidence threshold.

**Decision: advance to an isolated Cloudflare Workers compatibility spike; do not yet admit for production.**

The next spike must prove all of the following before any W03 dependency or production wiring is considered:

1. Build the Go program for `GOOS=js GOARCH=wasm` using a pinned Go toolchain and pinned upstream fastText commit.
2. Run the generated WASM plus the matching Go `wasm_exec.js` under Cloudflare's actual workerd/Wrangler local runtime, not merely Node.js or a generic browser Worker.
3. Load the quantized model from immutable embedded or build-time-pinned bytes using `langid.Load(bytes.NewReader(...))`; no runtime download, public URL, or filesystem assumption.
4. Measure compiled WASM size, full Worker upload size, cold initialization time, warm prediction CPU, peak isolate memory, and behavior under concurrent requests. Cloudflare's 128 MB isolate memory limit includes WASM allocations; Worker startup is limited to 1 second and Worker upload size to 64 MiB.
5. Verify the detector returns the expected product IDs for all 53 LuckRead locales. Explicit aliases: `tw -> zh`, `fil -> tl`; do not count aliases as additional model languages.
6. Build a held-out LuckRead corpus by language and text length, including all 53 locales, title-only samples, short posts, long posts, mixed scripts, and confusing pairs. Report per-language precision/recall and abstention rate. Keep Tatoeba upstream numbers separate from LuckRead test results.
7. Calibrate confidence thresholds on a validation set and report independent test results. The existing `0.55` service threshold is not accepted by this review.
8. Reject/abstain on empty, URL-only, numeric-only, code-only, too-short, mixed-language, unsupported, and low-confidence input. The original content remains readable when detection abstains.
9. Pin the exact model bytes by SHA-256 and include model attribution and CC-BY-SA 3.0 notice. Review the Go module's full source/testdata distribution size before adopting it as a build dependency.

### References

- Go implementation source and WebAssembly claim: https://github.com/slavabobik/fasttext
- Language identification API: https://github.com/slavabobik/fasttext/blob/main/langid/langid.go
- Upstream accuracy and short-text metrics: https://github.com/slavabobik/fasttext#how-well-does-lid176-detect-languages
- Official fastText model inventory and CC-BY-SA 3.0 license: https://fasttext.cc/docs/en/language-identification.html
- Pinned model artifact and SHA-256: https://huggingface.co/julien-c/fasttext-language-id/blob/0266da4549434de56667387618bc67dc6d2670ef/lid.176.ftz
- Cloudflare Workers Wasm and resource limits: https://developers.cloudflare.com/workers/runtime-apis/webassembly/ ; https://developers.cloudflare.com/workers/platform/limits/

This decision advances only a time-boxed, isolated compatibility experiment. It does not authorize a production dependency, new Worker, model upload, deployment, or translation activation.


## FastText Cloudflare workerd spike results (2026-12-28)

**Experiment PRs:** #2873 (isolated Go/WASM/workerd compatibility spike), #2874 (53-locale smoke corpus), #2875 (confusion-pair and short-text diagnostics).

**Pinned artifacts and runtime evidence:**
- Pure-Go implementation commit: `f0b89dc346a52784856aad696e59f10b2c5393ae`.
- Model artifact revision: `0266da4549434de56667387618bc67dc6d2670ef`.
- Model SHA-256: `8f3472cfe8738a7b6099e8e999c3cbfae0dcd15696aac7d7738a8039db603e83`.
- Model bytes: 938,013; compiled WASM bytes: 3,969,448; `wasm_exec.js`: 16,992 bytes.
- Go WASM build and local Wrangler/workerd execution passed. Four hard smoke cases (French, Japanese, Chinese, Thai) passed.
- The local diagnostic `wallMs` values are not Cloudflare CPU time, isolate memory, production latency, or startup measurements. No production bundle or deployed Worker measurements were taken.

**Observed corpus results:**
- 53-locale one-sentence smoke corpus: 52/53 labels matched (98.11%); Slovenian was predicted as Serbian (raw score 0.2271).
- At the exploratory raw-score line 0.55, 48/53 samples were accepted, 5 rejected, and none of the accepted five-dozen samples were wrong. This small hand-authored corpus cannot calibrate confidence or establish an acceptable false-accept rate.
- 16 confusion-pair samples: 13/16 matched (81.25%). Errors were Slovenian → Croatian (0.4084), Malay → Indonesian (0.5132), and Norwegian → Danish (0.5915). The Norwegian error demonstrates that a score above 0.55 can still be wrong.
- Short-text checks showed that valid Japanese, Chinese, Thai, Turkish, and Russian strings under 20 Unicode code points could have high scores. A universal 20-code-point minimum would reject legitimate short non-Latin content.
- Latin-script `hola` and `ciao` were misclassified as English. `ok`, numeric-only text, and URL-only text also received language labels. Raw score and text length alone do not safely identify no-content or short-content cases.
- Tiny score values slightly above 1 can occur from upstream floating-point behavior; these values are not calibrated probabilities.

**Updated decision: FastText remains research-only and is not admitted as the production source-language detector.** Do not wire it into `content-translation-service.ts`, do not use the existing 0.55 threshold as a production acceptance threshold, and do not add a universal 20-character/code-point gate. No source-language guess may silently proceed to M2M100.

**Required next evaluation before reconsidering FastText or another candidate:**
1. Build a genuinely representative, multi-sample held-out corpus for all 53 locales. Separate training/reference material, validation material for calibration, and final held-out evaluation material. Include real post titles, captions, short posts, long posts, and native/Latin scripts where applicable.
2. Report per-language precision, recall, false-accept rate, false-abstention rate, and confusion matrices by length bucket and script. Explicitly test the observed weak pairs above and mixed-script/mixed-language input.
3. Calibrate confidence only on a validation set, then publish independent held-out results. A raw fastText score is not a probability.
4. Define abstention behavior for empty, numeric-only, URL-only, code-only, mixed-language, unsupported, and genuinely ambiguous text. Do not implement a universal length rule that rejects short CJK/Thai content.
5. Measure the exact production W03 bundle, module initialization, cold-start and warm-request CPU, peak isolate memory, and concurrency/re-entrancy under workerd. The existing 3.97 MB WASM artifact is not a memory measurement.
6. Include model attribution and CC-BY-SA 3.0 obligations in any distribution review. Keep all experiment artifacts isolated from production dependencies until every admission gate is met.

PR #2875 is a diagnostics-only merge. It does not authorize a production dependency, model binding, detector wiring, route activation, deployment, or translation enablement.


## CLD3 Emscripten/Cloudflare Workers compatibility result (2026-12-28)

**Candidate tested:** `cld3-asm@4.0.0` with `emscripten-wasm-loader@3.0.3` in an isolated Wrangler/workerd Worker (PR #2877).

**Runtime evidence:**
- Initial harness attempt did not start because Wrangler `4.116.0` bundled workerd only through compatibility date `2026-08-06`. This was a harness version mismatch, not a CLD3 result.
- After upgrading the isolated harness to Wrangler `4.177.0` and pinning the harness compatibility date to `2026-12-17`, Wrangler bundling and local workerd startup both passed.
- The bundle emitted an additional warning that `emscripten-wasm-loader` invokes `nanoid` as a function even though it is imported as a namespace object. A test-only postinstall shim corrected the CLD3 runtime factory's namespace/default-export mismatch; no production dependency was patched.
- The first actual detection request then failed with `Error: environment detection error`. The 53-locale, 16-pair, and short-text corpora were not run; CLD3 has no measured LuckRead accuracy from this experiment.

**Upstream confirmation:** `kwonoj/cld3-asm` issue #135 (opened 2019-06-22) reports the same `environment detection error` when attempting to run `cld3-asm` in Cloudflare Workers. The maintainer said the generated browser bundle uses Worker interfaces that may not be fully implemented in Cloudflare Workers; raw WASM would require a separate build using `docker-cld3-wasm`. This matches the observed runtime failure.

**Decision: CLD3 via `cld3-asm@4.0.0` is not admitted and should not be added to W03.** A raw-WASM port is theoretically a separate engineering project, not a simple configuration fix. Do not keep expanding local patches to the old Emscripten loader. If revisited, it requires a reproducible pinned source/build, direct Workers-supported WASM instantiation, model/module tests, and a fresh 53-locale held-out benchmark. The experiment's green CI status means the known incompatibility was detected and classified correctly; it does not mean CLD3 runs or that the corpus passed.

Reference: https://github.com/kwonoj/cld3-asm/issues/135


## FastText multi-sample held-out benchmark harness (2026-12-28)

PR #2878 adds a reproducible diagnostic benchmark for the isolated pure-Go FastText/workerd spike. It does not change production W03 code or admit a detector.

### Datasets and coverage

- **Google FLEURS**: pinned dataset revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd`; use only the text metadata from `dev.tsv` and `test.tsv`, never download audio. It provides 50 of the 53 LuckRead product locales in this harness (Chinese `zh` is `cmn_hans_cn`; Tagalog/Filipino `fil` normalizes to model code `tl`; Norwegian uses `nb_no` and normalizes to model code `no`). FLEURS is published under CC BY 4.0 and contains 2009 n-way parallel sentences derived from FLORES dev/devtest. We deduplicate repeated speaker recordings by sentence ID, then sample up to 100 evenly spaced unique sentences per locale from each split, with a minimum of 25 unique sentences; actual counts vary by locale.
- **Amazon MASSIVE 1.1**: pinned revision `cf8448dca459d700b8a250b270e57f6d1444bf3e`; use the pinned `all/massive-validation.parquet` and `all/massive-test.parquet` files, filtering the `locale` column for `sq-AL`, `zh-TW`, and `is-IS` to cover Albanian `sq`, Traditional Chinese `tw`, and Icelandic `is`. The dataset is published under CC BY 4.0 and contains short localized assistant utterances. We sample 100 evenly spaced utterances per locale from each split.
- Combined benchmark coverage is all 53 product locale IDs. FLEURS provides up to 100 samples per locale per split (minimum 25 unique sentences); MASSIVE provides 100 per locale per split. Exact total counts are emitted by CI. Only public text fields are downloaded; raw corpus files and utterances are not committed or printed in CI logs.

### Evaluation method

- Development/validation samples are used only for diagnostic threshold curves; test samples are held out from threshold analysis.
- Report overall accuracy, per-locale accuracy, confidence-score coverage, accepted-wrong count, accepted precision, false-accept rate, length buckets (<=20, 21-50, 51-100, >100 Unicode code points), and top confusion pairs.
- The existing 0.55 score is retained only as a diagnostic comparison point. The runner reports a curve from 0.55 through 0.95 and does not choose a production threshold.
- Scores emitted by fastText are raw model scores, not calibrated probabilities. This benchmark does not itself establish calibrated confidence or an acceptable production false-accept rate.
- FLEURS is read-speech transcription from parallel benchmark sentences; MASSIVE is localized voice-assistant utterances. Neither is a complete proxy for LuckRead social posts, creator captions, code-mixed content, or arbitrary user-generated text. Passing results would still require additional natural-content, mixed-language, short-post, and resource tests.

### Decision remains unchanged

FastText remains **research-only**. No production detector, route, provider invocation, R2/Neon path, secret, or W03 deployment is changed. The benchmark must complete successfully and its per-locale/threshold output must be reviewed before deciding whether to invest in calibration/abstention work. A CI pass means the benchmark ran and reported results, not that a detector has been admitted.

### Dataset attribution

- Google Research, FLEURS: https://huggingface.co/datasets/google/fleurs (CC BY 4.0); paper: https://arxiv.org/abs/2205.12446
- Amazon Science, MASSIVE 1.1: https://huggingface.co/datasets/AmazonScience/massive (CC BY 4.0); paper: https://arxiv.org/abs/2204.08582


### Observed benchmark results (2026-12-28, CI run 52314460884)

The final pinned benchmark completed in local workerd with 5,300 development samples and 5,300 held-out test samples across all 53 locale IDs (100 per locale per split). It used the existing Go/WASM FastText model and did not change production code.

**Held-out test (5,300 samples):**
- Raw top-1 accuracy: 5,015/5,300 = **94.623%**.
- At raw score >= 0.55: 4,731 accepted, 569 abstained, 85 accepted-wrong; coverage **89.264%**, accepted precision **98.203%**, false-accept rate among accepted **1.797%**.
- At raw score >= 0.95: 3,298 accepted, 2,002 abstained, 2 accepted-wrong; coverage **62.226%**, accepted precision **99.939%**, false-accept rate among accepted **0.061%**. The remaining high-score errors were Azerbaijani → Turkish and Icelandic → Danish.
- Development split raw top-1 accuracy was 94.887%; its score curve was diagnostic only and was not used to claim test accuracy.

**Per-locale failures at the 0.55 line:**
- Malay: 32/100 correct; 52 accepted-wrong predictions were Malay → Indonesian.
- Croatian: 63/100 correct.
- Javanese: 65/100 correct.
- Uzbek: 65/100 correct.
- Icelandic: 84/100 correct.
- Swahili: 85/100 correct.
- Cebuano: 90/100 correct.
- Norwegian: 91/100 correct.
- Traditional Chinese: 91/100 correct.
- Albanian: 92/100 correct.

**Largest held-out confusion pairs:** Malay → Indonesian (52), Chinese → Japanese (7), Cebuano → Tagalog (3), Javanese → Indonesian (3), Azerbaijani → Turkish (2), Norwegian → Danish (2), and Slovak → Czech (2).

**Length sensitivity:** samples <=20 Unicode code points achieved 83.212% accuracy and a 6.723% false-accept rate at 0.55; samples >100 code points achieved 95.320% accuracy and a 1.603% false-accept rate. This reinforces that short text needs explicit abstention handling; a universal minimum-length gate is still unsafe for short CJK/Thai content.

**Decision: FastText is not admitted to production.** Overall accuracy hides unacceptable per-language failures. Raising the raw threshold to 0.95 reduces false acceptance but leaves Malay, Croatian, Javanese, and Uzbek with zero accepted coverage in this test, while Azerbaijani and Icelandic still produce high-score false accepts. A single global raw-score threshold therefore cannot meet the 53-language requirement. Do not wire this model into the W03 production translation service. A future candidate must demonstrate per-locale quality and calibrated abstention on independent held-out data, including the failing language pairs above.


## Whatlang pure-Rust/WASM candidate evaluation (PR #2879)

**Candidate:** `whatlang-rs 0.18.0` (MIT), a pure-Rust trigram language identification library. Upstream lists 70 ISO 639-3 languages and exposes both a confidence value and an `is_reliable()` flag. Source: https://github.com/greyblake/whatlang-rs

**LuckRead locale coverage from the upstream enum:** 46/53 after explicit aliases (`cmn -> zh`, `nob -> no`, `tgl -> fil`, `pes -> fa`, `mya -> my`, `khm -> km`, etc.). Missing locales are Malay (`ms`), Cebuano (`ceb`), Irish (`ga`), Kazakh (`kk`), Swahili (`sw`), Albanian (`sq`), and Icelandic (`is`). This means Whatlang cannot be a standalone 53-locale detector even if its accuracy on supported languages is high.

PR #2879 adds an isolated `wasm32-unknown-unknown` wrapper with a small C ABI and direct `WebAssembly.Instance` initialization in workerd. The shared pinned FLEURS/MASSIVE benchmark is reused; Whatlang's native reliability flag is retained separately from its confidence score and incorporated into acceptance metrics. Unsupported languages remain visible as misses/abstentions; they are not silently remapped.

**Admission status: pending experimental evidence, not production-admitted.** The experiment will establish whether direct WASM execution is compatible with workerd, measure module size, and compare per-locale accuracy and abstention with FastText. Its 46/53 coverage gap is a hard limitation; it could only be considered as part of a separately justified fallback/consensus design if that design remains simpler and safer than a single complete detector. No W03 production dependency, route, translation provider call, R2/Neon access, secret, or deployment is changed.

### Observed Whatlang results (2026-12-28, CI run 52316287929)

The pure-Rust WASM module initialized successfully in local workerd. The final optimized module was **284,929 bytes**. Cargo dependencies are pinned in the committed Cargo.lock; wrapper unit tests and locked WASM build passed.

The Russian ISO 639-3 mapping (rus -> ru) was corrected before this final run. The held-out metrics below use that corrected mapping.

**Held-out test (5,300 samples):**
- Top-1 accuracy: 4,518/5,300 = **85.245%**.
- Whatlang's built-in is_reliable() accepted 4,434/5,300 = **83.660%** of samples.
- Among built-in-reliable samples, **315 were wrong**; accepted precision **92.896%**, false-accept rate **7.104%**.
- At raw confidence >= 0.95 (still gated by is_reliable()): coverage **82.679%**, 307 accepted-wrong; accepted precision **92.994%**. Raising the threshold barely improves false acceptance.
- This is materially worse than FastText on the same benchmark (94.623% top-1; 1.797% false-accept rate at raw score >= 0.55).

**Unsupported LuckRead locales:** Cebuano (ceb), Irish (ga), Icelandic (is), Kazakh (kk), Malay (ms), Albanian (sq), and Swahili (sw) each had 0/100 correct predictions. More importantly, the built-in reliability flag still accepted many wrong predictions: Malay 93/100, Cebuano 84/100, Kazakh 75/100, Irish 30/100, Swahili 26/100.

**Largest confusion pairs:** Malay -> Indonesian (100), Cebuano -> Tagalog (97), Kazakh -> Belarusian (82), Irish -> Welsh (54), Albanian -> French (54), Swahili -> Shona (48).

**Decision: Whatlang is not admitted, including as an automatic fallback.** Its smaller WASM size and direct workerd compatibility do not compensate for 46/53 inventory coverage, 0% accuracy on seven LuckRead locales, and a 7.104% false-accept rate among samples marked reliable. Do not combine it with FastText or wire it into W03 without a separately justified consensus design that demonstrably improves held-out precision without silently failing unsupported locales.
## CLD3 Emscripten Worker-branch probe (PR #2881)

Three isolated workerd probes were performed against pinned cld3-asm 4.0.0:
- No global shim: Emscripten returned `environment detection error`.
- Browser `window = globalThis` alias: initialization advanced but failed with `ReferenceError: document is not defined`.
- Worker-only `importScripts` sentinel plus a minimal `location.href` URL: Wrangler bundling and workerd startup passed, but the actual detector request did not complete within the 15-second probe timeout. The corpus was not run.

The Emscripten bundle still emits a runtime warning that the `nanoid` namespace import is not callable. This is another sign that the published loader path is not a clean Worker-compatible runtime.

**Decision: CLD3 remains not admitted.** We stop rather than adding fake DOM, XMLHttpRequest, Node filesystem emulation, or further shims. A future CLD3 attempt would need a separately compiled direct WASM module with a minimal Worker ABI and independently verified initialization; the existing cld3-asm package is not usable in W03 workerd.
## langid.js candidate evaluation (PR #2882)

**Candidate:** saffsd/langid.js, a direct JavaScript port of langid.py, pinned to upstream commit 92b670ec3bed2aae5a6ba4c6321a169493dd7033. The full model contains 97 ISO 639-1 language classes and is trained from five domains (government documents, software documentation, newswire, Wikipedia, and web crawls). Its source uses byte n-grams and typed arrays and has a BSD-style redistribution license.

**LuckRead locale coverage:** 52/53 with explicit aliases (`nb -> no`, `tl` retained as the Filipino/Tagalog alias, `zh` for both Chinese variants). Cebuano (`ceb`) is not in the model inventory. The upstream full model file is 14,033,105 bytes before bundling; Wrangler's actual compressed bundle size and workerd memory/runtime must be measured before considering it viable.

PR #2882 builds a transient bundle from the pinned upstream model and classifier, strips verbose console logging, and runs the shared pinned FLEURS/MASSIVE 53-locale held-out benchmark in local workerd. The model is not committed to the repository and is not fetched at runtime. Its softmax over log-probabilities is diagnostic only and is not assumed to be calibrated.

**Admission status: pending experimental evidence, not production-admitted.** This candidate is worth testing because it has much broader locale coverage than Whatlang and a pure JavaScript Worker-compatible implementation, but the model size, 2014 training snapshot, Cebuano gap, and per-locale false-accept behavior are open risks. No production W03 dependency, route, R2/Neon access, secret, deployment, or translation activation is changed.
### Observed langid.js results (2026-12-28, CI run 52320246505)

The pinned model initialized successfully in workerd. Upstream model size was 14,033,305 bytes; the generated bundle was 14,036,677 bytes; Wrangler reported 13,709.31 KiB upload and 2,340.15 KiB gzip. The bundle therefore fits the tested Worker upload path, but size alone does not admit the detector.

Model SHA-256: `0191bf4badd5e2e4f6c9ad704d0d24bf1c6f97232c3eba7be96966357054024d`. Source classifier SHA-256: `185654612fad241f8a8d52ab849390bceb337077e2f6f7441678452c9e0442b7`. The upstream commit is pinned to `92b670ec3bed2aae5a6ba4c6321a169493dd7033`.

**Held-out test (5,300 samples):**
- Top-1 accuracy: 4,853/5,300 = **91.566%**.
- At diagnostic softmax >= 0.55: 5,259 accepted, 41 abstained, 418 accepted-wrong; coverage **99.226%**, accepted precision **92.052%**, false-accept rate **7.948%**.
- At softmax >= 0.95: 5,037 accepted, 263 abstained, 306 accepted-wrong; coverage **95.038%**, accepted precision **93.925%**, false-accept rate **6.075%**. The score threshold does not provide safe abstention.
- Development split top-1 accuracy was 91.038%.

**Per-locale failures at the 0.55 line:** Cebuano 0/100, Burmese 0/100, Uzbek 0/100, Malay 39/100, Javanese 70/100, Danish 89/100.

**Largest held-out confusion pairs:** Cebuano → Tagalog (100), Malay → Indonesian (61), Burmese → Chinese (40), Burmese → Khmer (36), Uzbek → Indonesian (22).

**Decision: langid.js is not admitted.** It is Worker-compatible and covers 52/53 locale IDs, but its 91.566% top-1 accuracy and 7.948% false-accept rate are materially worse than FastText on the same benchmark (94.623% and 1.797%). The 2014 model confidently misclassifies Cebuano, Burmese, Uzbek, and Malay. Do not wire it into W03 production.
## FastText + langid.js consensus diagnostic (PR #2884, 2026-12-28, CI run 52352357719)

PR #2884 compared per-sample predictions from the isolated FastText and langid.js workerd experiments using the same pinned FLEURS/MASSIVE data. Both runs produced 5,300 development and 5,300 held-out test predictions across all 53 LuckRead locale IDs. The experiment exported only source/split/locale labels, predictions, raw diagnostic scores, code-point lengths, reliability flags, and SHA-256 text fingerprints. Raw utterance text was not written to artifacts or committed; GitHub Actions prediction artifacts expire after one day.

### Held-out agreement and consensus

**Raw model agreement (no threshold):**
- The models agreed on 4,755/5,300 samples (89.717% coverage).
- 63 of those agreements were wrong; agreement-only false-accept rate was **1.325%**.

**Diagnostic threshold pairs (FastText score / langid.js softmax):**

| FastText / langid.js | Accepted | Coverage | Accepted-wrong | Accepted precision | False-accept rate |
|---|---:|---:|---:|---:|---:|
| 0.55 / 0.55 | 4,442 | 83.811% | 41 | 99.077% | 0.923% |
| 0.75 / 0.75 | 4,117 | 77.679% | 14 | 99.660% | 0.340% |
| 0.95 / 0.75 | 3,177 | 59.943% | 1 | 99.969% | 0.031% |

The individual held-out baselines at 0.55 were FastText 85 accepted-wrong (1.797% false-accept rate) and langid.js 418 accepted-wrong (7.948% false-accept rate). Agreement improves the aggregate result but does not make the pair safe across all product locales.

### Per-locale failures

- At 0.55 / 0.55, Malay (ms) had 43% coverage and 35 accepted-wrong predictions (81.395% false-accept rate); Cebuano (ceb) had 3% coverage and all 3 accepted predictions were wrong; Javanese (jv) had 9% coverage and 2 accepted-wrong predictions (22.222% false-accept rate). Burmese (my) and Uzbek (uz) had zero consensus coverage.
- At 0.75 / 0.75, Malay still had 13% coverage with 12 accepted-wrong predictions (92.308% false-accept rate); Cebuano had 1% coverage with one accepted-wrong prediction; Burmese and Uzbek remained at zero coverage. Irish, Croatian, Javanese, Norwegian, Slovenian, and Swahili also had low coverage.
- At 0.95 / 0.75, aggregate false acceptance fell to one Icelandic → Danish error, but consensus coverage fell to 59.943%. There was zero coverage for Cebuano, Irish, Croatian, Javanese, Malay, Burmese, Slovenian, Swahili, and Uzbek. Icelandic had only 34% coverage and still produced the remaining false accept.

### Decision

**FastText + langid.js consensus is not admitted to production.** No tested global threshold pair balances low false acceptance with acceptable per-locale coverage. Lower thresholds still accept serious Malay, Cebuano, and Javanese errors; higher thresholds suppress translation for many locales, while one high-score Icelandic → Danish error remains. The models' scores are not calibrated probabilities, and FLEURS/MASSIVE are read-speech and assistant-utterance datasets rather than representative social posts, captions, code-mixed text, and creator content.

Do not wire this consensus into W03, do not use it as a silent fallback, and do not enable translation. A future detector must demonstrate independently calibrated per-locale quality and abstention on representative held-out user-generated text, with production bundle/startup/CPU/memory/concurrency measurements. The consensus experiment made no production W03, R2, Neon, secret, route, configuration, or deployment changes.
