# W03 detector agreement diagnostics

This research-only experiment measures whether independent FastText and langid.js predictions improve abstention and false-accept behavior when both models agree.

## Method

- Reuses the exact pinned FLEURS and MASSIVE dataset revisions and deterministic 5,300 development / 5,300 held-out sample set from the two existing workerd spikes.
- Each detector runs in its own local workerd process and exports only metadata and predictions: dataset source/split, locale, expected label, predicted label, raw score, reliability flag, code-point length, and SHA-256 of the sample text.
- Raw utterance text is never written to the artifact. Prediction artifacts are retained for one day in GitHub Actions and are not committed to the repository.
- The consensus runner aligns records by source, split, locale, and stable sample index, then verifies that text SHA-256 and code-point length match; it rejects missing, duplicate, or mismatched samples.
- Reports raw agreement, standalone detector baselines, and a 3×3 threshold grid. Consensus accepts only when both detectors return the same language, FastText does not mark the result unreliable, and both diagnostic scores meet their configured thresholds.
- Per-locale and text-length coverage, accepted-wrong counts, precision, false-accept rate, and confusion pairs are reported.

## Interpretation

Both models use uncalibrated scores. Thresholds are diagnostic, not production policy. Agreement can still be wrong, and langid.js has no Cebuano class, so consensus cannot independently cover all 53 LuckRead locales. A passing CI run does not admit a detector.

No production W03 code, dependencies, routes, secrets, R2, Neon, Worker configuration, or deployment is changed.
