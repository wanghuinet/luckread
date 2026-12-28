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
